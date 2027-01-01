import { supplierReceiptBlocked } from "./order-closure";
import { Injectable, computed, inject, signal } from "@angular/core";
import { FIRESTORE } from "./firebase.providers";
import { BusinessScopeService } from "./business-scope.service";
import { BusinessId, normalizeBusinessId } from "./rbac.constants";
import {
  AllocationMeta,
  INVENTORY_ALLOCATIONS_COLLECTION,
  InventoryAllocation,
  allocationDocId,
  applyAllocationConsume,
  applyAllocationRelease,
  applyAllocationReserve,
  emptyAllocation,
  normalizeAllocation,
  reservationCapForLine,
} from "./inventory-allocations";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  Transaction,
  where,
} from "firebase/firestore";

export interface InventoryItem {
  inventory_id: string;
  business_id: BusinessId;
  title: string;
  sku?: string;
  product_id?: string | null;
  variant_id?: string | null;
  category_hint: string | null;
  supplier_id: string | null;
  variant_name: string | null;
  color_name: string | null;
  size_label: string | null;
  /**
   * Existencia fisica total: incluye lo apartado, lo que esta en revision y lo
   * dañado. Es lo que hay en la bodega si lo cuentas a mano.
   */
  on_hand_qty: number;
  reserved_qty?: number;
  /** Lo que se puede vender hoy: on_hand_qty menos apartado, revision y daño. */
  available_qty: number;
  in_review_qty?: number;
  damaged_qty?: number;
  min_stock?: number;
  max_stock?: number;
  supplier_lead_days?: number;
  unit_price: number | null;
  notes: string | null;
  image_urls: string[];
  source_reason: "devolucion" | "ajuste_manual";
  reservations?: Record<string, InventoryReservation>;
  idempotency_keys?: Record<string, string>;
  created_at?: any;
  updated_at?: any;
}

/**
 * Campos que ya no se escriben pero pueden existir en documentos viejos.
 * `quantity_on_hand` guardaba la cantidad *disponible*, no la existencia, pese
 * a su nombre. Solo se lee al normalizar; nunca se vuelve a escribir.
 * La migracion `firebase:migrate-inventory-qty` los limpia.
 */
export interface LegacyInventoryFields {
  quantity_on_hand?: number;
}

export interface InventoryQuantities {
  onHand: number;
  reserved: number;
  available: number;
  inReview: number;
  damaged: number;
}

function safeInventoryQty(value: unknown): number {
  const parsed = Number(value ?? 0);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.trunc(parsed));
}

/**
 * Unico lugar donde se interpretan las cantidades de un documento de
 * inventario crudo. Existe porque los documentos viejos solo traen
 * `quantity_on_hand`, que a pesar del nombre guardaba la cantidad
 * *disponible*: en esos casos lo apartado, lo dañado y lo que esta en revision
 * se suman de vuelta para reconstruir la existencia fisica.
 */
export function readInventoryQuantities(data: Record<string, unknown> | null | undefined): InventoryQuantities {
  const source = data || {};
  const reserved = safeInventoryQty(source["reserved_qty"]);
  const inReview = safeInventoryQty(source["in_review_qty"]);
  const damaged = safeInventoryQty(source["damaged_qty"]);

  const hasOnHand = source["on_hand_qty"] !== undefined && source["on_hand_qty"] !== null;
  const hasAvailable = source["available_qty"] !== undefined && source["available_qty"] !== null;
  const legacyAvailable = safeInventoryQty(source["quantity_on_hand"]);

  const available = hasAvailable ? safeInventoryQty(source["available_qty"]) : legacyAvailable;
  const onHand = hasOnHand
    ? safeInventoryQty(source["on_hand_qty"])
    : available + reserved + inReview + damaged;

  return { onHand, reserved, available, inReview, damaged };
}

export interface InventoryReservation {
  qty: number;
  order_number: string;
  status: "reserved" | "released" | "consumed";
  updated_at: string;
}

export interface ReserveStockInput {
  sku: string;
  qty: number;
  orderId: string;
  orderItemId: string;
  idempotencyKey: string;
  /** Las reservas de proveedor verifican el pedido antes de modificar existencias. */
  allocation?: AllocationMeta;
}

export class InventoryStockInsufficientError extends Error {
  constructor(
    readonly inventoryId: string,
    readonly available: number,
    readonly requested: number,
  ) {
    super(`Stock insuficiente para ${inventoryId}. Disponible ${available}, requerido ${requested}.`);
    this.name = "InventoryStockInsufficientError";
  }
}

export interface ReleaseReservationInput {
  sku: string;
  qty: number;
  orderId: string;
  orderItemId: string;
  idempotencyKey: string;
}

export interface ConsumeOnDeliveryInput {
  sku: string;
  qty: number;
  orderId: string;
  orderItemId: string;
  idempotencyKey: string;
  /**
   * Total entregable de la línea. Con asignación, lo pedido se acota a lo que la línea aún no
   * entregó: caja de 2 + entrega completa de 3 = consumo 1 sin faltante, y una caja que llega
   * después de la entrega completa no reporta faltante falso (FIX 03B-1.1).
   */
  lineQty?: number;
}

/**
 * Resultado de una mutación acotada por línea. `applied` es lo que realmente se movió;
 * `shortfall` lo que se pidió y la línea no tenía apartado en ese documento (no se toma de
 * reservas ajenas ni de lo disponible). `skipped`: la llave ya estaba aplicada o no existe
 * el documento.
 */
export interface InventoryLineMutationResult {
  inventoryId: string;
  requested: number;
  applied: number;
  shortfall: number;
  skipped: boolean;
}

export interface ReceiveInboundInput {
  sku: string;
  product_id?: string | null;
  variant_id?: string | null;
  business_id?: BusinessId;
  qty: number;
  unit_price?: number | null;
  supplierOperationId: string;
  lineId: string;
  idempotencyKey: string;
  title?: string;
  supplier_id?: string | null;
  variant_name?: string | null;
  color_name?: string | null;
  image_url?: string | null;
  notes?: string | null;
  receipt_reason?: string | null;
  /**
   * Apartar para un pedido en la MISMA transacción que la entrada (FIX 03B-1). Evita que
   * otra sesión aparte las piezas recién ingresadas entre la recepción y la reserva, y que
   * un fallo entre ambas deje la mercancía disponible sin su pedido.
   */
  reserveFor?: {
    orderId: string;
    orderItemId: string;
    qty: number;
    idempotencyKey: string;
    allocation?: AllocationMeta;
  } | null;
}

export interface InventoryMutationOptions {
  refreshCache?: boolean;
}

export type InventoryMovementType =
  | "receipt"
  | "reserve"
  | "release"
  | "sale"
  | "return"
  | "quality_approve"
  | "damage"
  | "scrap"
  | "adjustment";

export interface InventoryMovement {
  movement_id: string;
  business_id: BusinessId;
  inventory_id: string;
  type: InventoryMovementType;
  delta_on_hand: number;
  delta_available: number;
  delta_reserved: number;
  delta_in_review: number;
  delta_damaged: number;
  write_off_amount: number;
  order_id: string | null;
  order_item_id: string | null;
  return_id: string | null;
  reason: string | null;
  actor: string | null;
  idempotency_key: string;
  created_at?: any;
}

export interface ReceiveReturnInput {
  inventoryId: string;
  product_id?: string | null;
  variant_id?: string | null;
  business_id?: BusinessId;
  qty: number;
  returnId: string;
  orderId: string;
  orderItemId: string;
  idempotencyKey: string;
  title: string;
  sku?: string | null;
  supplier_id?: string | null;
  category_hint?: string | null;
  variant_name?: string | null;
  color_name?: string | null;
  size_label?: string | null;
  unit_price?: number | null;
  image_url?: string | null;
  notes?: string | null;
}

@Injectable({ providedIn: "root" })
export class InventoryService {
  private colRef = collection(FIRESTORE, "inventory_items");
  private movementsColRef = collection(FIRESTORE, "inventory_movements");
  private allocationsColRef = collection(FIRESTORE, INVENTORY_ALLOCATIONS_COLLECTION);
  private businessScope = inject(BusinessScopeService);
  private rows = signal<InventoryItem[]>([]);
  private movementRows = signal<InventoryMovement[]>([]);
  /**
   * Algún consumidor pidió el historial de movimientos en esta sesión. Las recargas
   * posteriores a una mutación solo vuelven a leerlo si es así: el detalle de pedido
   * no usa movimientos y antes descargaba la colección completa en cada acción.
   */
  private movementsRequested = false;

  items = computed(() => {
    const active = this.businessScope.activeBusinessIds();
    return this.rows().filter((item) => active.includes(item.business_id || "bm"));
  });

  movements = computed(() => {
    const active = this.businessScope.activeBusinessIds();
    return this.movementRows().filter((row) => active.includes(row.business_id || "bm"));
  });

  movementsFor(inventoryId: string): InventoryMovement[] {
    return this.movements().filter((row) => row.inventory_id === inventoryId);
  }

  async loadFromFirestore(options: { includeMovements?: boolean } = {}): Promise<void> {
    const includeMovements = options.includeMovements !== false;
    if (includeMovements) this.movementsRequested = true;
    const q = query(this.colRef, where("business_id", "in", this.businessScope.availableBusinessIds()));
    const [snapshot, movementSnapshot] = await Promise.all([
      getDocs(q),
      includeMovements
        ? getDocs(query(this.movementsColRef, where("business_id", "in", this.businessScope.availableBusinessIds())))
        : Promise.resolve(null),
    ]);

    const rows = snapshot.docs
      .map((entry) => {
        const data = entry.data() as Partial<InventoryItem>;
        return this.normalizeItem(data, entry.id);
      })
      .sort((a, b) => this.toMillis(b.updated_at) - this.toMillis(a.updated_at));

    this.rows.set(rows);
    if (!movementSnapshot) return;
    this.movementRows.set(
      movementSnapshot.docs
        .map((entry) => this.normalizeMovement(entry.id, entry.data() as Record<string, unknown>))
        .sort((a, b) => this.toMillis(b.created_at) - this.toMillis(a.created_at)),
    );
  }

  async getBySku(sku: string, businessId?: BusinessId): Promise<InventoryItem | null> {
    const cleanSku = String(sku || "").trim();
    if (!cleanSku) return null;
    const resolvedBusinessId = normalizeBusinessId(businessId || this.businessScope.writeBusinessId());

    const directSnap = await getDoc(doc(this.colRef, cleanSku));
    if (directSnap.exists()) {
      const item = this.normalizeItem(directSnap.data() as Partial<InventoryItem>, directSnap.id);
      if (item.business_id === resolvedBusinessId) return item;
    }

    const snapshot = await getDocs(query(
      this.colRef,
      where("business_id", "==", resolvedBusinessId),
      where("sku", "==", cleanSku),
      limit(5),
    ));
    const item = snapshot.docs
      .map((entry) => this.normalizeItem(entry.data() as Partial<InventoryItem>, entry.id))
      .find((row) => row.business_id === resolvedBusinessId) || null;
    return item;
  }

  async save(item: InventoryItem, idempotencyKey?: string): Promise<string> {
    const itemId = (item.inventory_id || "").trim() || this.buildInventoryId(item.title);
    const ref = doc(this.colRef, itemId);
    const idKey = idempotencyKey ? this.safeIdempotencyKey(idempotencyKey) : null;
    await runTransaction(FIRESTORE, async (tx) => {
      const snap = await tx.get(ref);
      const current = snap.exists() ? this.normalizeItem(snap.data() as Partial<InventoryItem>, snap.id) : null;
      const idMap = current?.idempotency_keys || {};
      if (idKey && idMap[idKey]) return;

      const onHand = this.toSafeQty(item.on_hand_qty);
      const reserved = this.toSafeQty(item.reserved_qty ?? 0);
      const inReview = this.toSafeQty(item.in_review_qty ?? current?.in_review_qty ?? 0);
      const damaged = this.toSafeQty(item.damaged_qty ?? current?.damaged_qty ?? 0);
      const available = this.toSafeQty(item.available_qty ?? onHand - reserved - inReview - damaged);
      const nowIso = new Date().toISOString();
      const payload: InventoryItem = {
        ...item,
        inventory_id: itemId,
        business_id: normalizeBusinessId(item.business_id || this.businessScope.writeBusinessId()),
        title: (item.title || "").trim(),
        sku: (item.sku || this.generateSku(item.title)).trim(),
        product_id: item.product_id || null,
        variant_id: item.variant_id || null,
        category_hint: item.category_hint || null,
        supplier_id: item.supplier_id || null,
        variant_name: item.variant_name || null,
        color_name: item.color_name || null,
        size_label: item.size_label || null,
        on_hand_qty: onHand,
        reserved_qty: reserved,
        available_qty: available,
        in_review_qty: inReview,
        damaged_qty: damaged,
        min_stock: this.toSafeQty(item.min_stock ?? current?.min_stock ?? 0),
        max_stock: this.toSafeQty(item.max_stock ?? current?.max_stock ?? 0),
        supplier_lead_days: this.toSafeQty(item.supplier_lead_days ?? current?.supplier_lead_days ?? 0),
        unit_price: this.toSafePrice(item.unit_price),
        notes: item.notes || null,
        image_urls: Array.isArray(item.image_urls) ? item.image_urls.filter(Boolean) : [],
        source_reason: item.source_reason || "devolucion",
        reservations: this.normalizeReservations(item.reservations),
        created_at: current?.created_at ?? item.created_at ?? nowIso,
        updated_at: nowIso,
        idempotency_keys: this.withIdempotency(idMap, idKey, nowIso),
      };

      tx.set(ref, {
        ...payload,
        created_at: snap.exists() ? (snap.data() as any)["created_at"] ?? serverTimestamp() : serverTimestamp(),
        updated_at: serverTimestamp(),
      }, { merge: true });
    });
    await this.reloadAfterMutation();
    return itemId;
  }

  async delete(itemId: string, idempotencyKey?: string): Promise<void> {
    const ref = doc(this.colRef, itemId);
    const idKey = idempotencyKey ? this.safeIdempotencyKey(idempotencyKey) : null;
    if (!idKey) {
      await deleteDoc(ref);
      await this.reloadAfterMutation();
      return;
    }

    await runTransaction(FIRESTORE, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) return;
      const data = snap.data() as Record<string, any>;
      const idMap = (data["idempotency_keys"] || {}) as Record<string, string>;
      if (idMap[idKey]) return;
      tx.delete(ref);
    });
    await this.reloadAfterMutation();
  }

  async adjustQuantity(itemId: string, delta: number, idempotencyKey?: string): Promise<void> {
    const ref = doc(this.colRef, itemId);
    const idKey = idempotencyKey ? this.safeIdempotencyKey(idempotencyKey) : null;
    const movementId = idKey || `adjust_${itemId}_${Date.now()}`;
    await runTransaction(FIRESTORE, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) return;
      const row = this.normalizeItem(snap.data() as Partial<InventoryItem>, snap.id);
      if (idKey && row.idempotency_keys?.[idKey]) return;

      const currentOnHand = this.toSafeQty(row.on_hand_qty);
      const reserved = this.toSafeQty(row.reserved_qty ?? 0);
      const held = this.heldQty(row);
      // Nunca por debajo de lo apartado, en revisión o dañado; disponible excluye todo eso (FIX 03B-1).
      const nextOnHand = Math.max(reserved + held, this.toSafeQty(currentOnHand + delta));
      const nextAvailable = this.toSafeQty(nextOnHand - reserved - held);
      const nowIso = new Date().toISOString();
      tx.update(ref, {
        on_hand_qty: nextOnHand,
        reserved_qty: reserved,
        available_qty: nextAvailable,
        updated_at: serverTimestamp(),
        idempotency_keys: this.withIdempotency(row.idempotency_keys || {}, idKey, nowIso),
      });
      this.writeMovement(tx, movementId, row.business_id, itemId, "adjustment", {
        onHand: nextOnHand - currentOnHand,
        available: nextAvailable - this.toSafeQty(row.available_qty ?? currentOnHand - reserved),
      }, { reason: "Ajuste manual" });
    });
    await this.reloadAfterMutation();
  }

  /** La entrada y la reserva se confirman después de leer la línea de proveedor.
   * Volver a comprobar el pedido dentro de la transacción que mueve existencias. */
  private async checkLinkedReceipt(tx: Transaction, orderId: string, allocation?: AllocationMeta): Promise<void> {
    if (allocation?.source !== "supplier_receipt") return;
    const order = await tx.get(doc(FIRESTORE, "orders", orderId));
    if (!order.exists() || supplierReceiptBlocked(order.data())) {
      throw new Error("El pedido ya no admite recepción de mercancía.");
    }
  }

  async reserveStock(input: ReserveStockInput, options: InventoryMutationOptions = {}): Promise<void> {
    const inventoryId = (input.sku || "").trim();
    if (!inventoryId) throw new Error("sku requerido para reservar");
    const qty = this.toSafeQty(input.qty);
    if (qty <= 0) throw new Error("cantidad requerida para reservar");
    const idKey = this.safeIdempotencyKey(input.idempotencyKey);
    const ref = doc(this.colRef, inventoryId);
    const allocationRef = this.allocationRef(input.orderId, input.orderItemId, inventoryId);

    await runTransaction(FIRESTORE, async (tx) => {
      const [snap, allocationSnap] = await Promise.all([tx.get(ref), tx.get(allocationRef)]);
      if (!snap.exists()) throw new Error(`Inventario no encontrado para sku ${inventoryId}`);
      const row = this.normalizeItem(snap.data() as Partial<InventoryItem>, snap.id);
      if (row.idempotency_keys?.[idKey]) return;
      await this.checkLinkedReceipt(tx, input.orderId, input.allocation);

      const onHand = this.toSafeQty(row.on_hand_qty);
      const reserved = this.toSafeQty(row.reserved_qty ?? 0);
      const held = this.heldQty(row);
      // Lo dañado o en revisión no se puede apartar aunque el campo guardado diga otra cosa.
      const available = Math.min(this.toSafeQty(row.available_qty ?? onHand - reserved), Math.max(0, onHand - reserved - held));
      const reservations = this.normalizeReservations(row.reservations);
      if (qty > available) {
        throw new InventoryStockInsufficientError(inventoryId, available, qty);
      }

      const nextReserved = reserved + qty;
      const nextAvailable = Math.max(0, onHand - nextReserved - held);
      const nextReservations = this.addReservation(reservations, input.orderId, qty);
      const nowIso = new Date().toISOString();
      tx.update(ref, {
        reserved_qty: nextReserved,
        available_qty: nextAvailable,
        reservations: nextReservations,
        updated_at: serverTimestamp(),
        idempotency_keys: this.withIdempotency(row.idempotency_keys || {}, idKey, nowIso),
      });
      this.writeMovement(tx, idKey, row.business_id, inventoryId, "reserve", {
        available: -qty,
        reserved: qty,
      }, { orderId: input.orderId, orderItemId: input.orderItemId });
      const allocation = this.readAllocation(allocationSnap) || emptyAllocation({
        businessId: row.business_id,
        orderId: input.orderId,
        orderItemId: input.orderItemId,
        inventoryId,
        meta: input.allocation,
      });
      this.writeAllocation(tx, allocationRef, applyAllocationReserve(allocation, qty, idKey), !allocationSnap.exists());
    });

    if (options.refreshCache !== false) {
      await this.refreshCacheAfterMutation();
    }
  }

  /**
   * Libera lo apartado por UNA línea de pedido. El tope es lo que esa línea (o, en pedidos
   * anteriores a FIX 03B-1, ese pedido) tiene apartado en el documento: antes se restaba del
   * `reserved_qty` global y podía liberar reservas de otros pedidos del mismo SKU.
   */
  async releaseReservation(input: ReleaseReservationInput, options: InventoryMutationOptions = {}): Promise<InventoryLineMutationResult> {
    const inventoryId = (input.sku || "").trim();
    if (!inventoryId) throw new Error("sku requerido para liberar reserva");
    const qty = this.toSafeQty(input.qty);
    if (qty <= 0) throw new Error("cantidad requerida para liberar reserva");
    const idKey = this.safeIdempotencyKey(input.idempotencyKey);
    const ref = doc(this.colRef, inventoryId);
    const allocationRef = this.allocationRef(input.orderId, input.orderItemId, inventoryId);

    const result = await runTransaction(FIRESTORE, async (tx): Promise<InventoryLineMutationResult> => {
      const [snap, allocationSnap] = await Promise.all([tx.get(ref), tx.get(allocationRef)]);
      if (!snap.exists()) return { inventoryId, requested: qty, applied: 0, shortfall: qty, skipped: true };
      const row = this.normalizeItem(snap.data() as Partial<InventoryItem>, snap.id);
      if (row.idempotency_keys?.[idKey]) return { inventoryId, requested: qty, applied: 0, shortfall: 0, skipped: true };

      const onHand = this.toSafeQty(row.on_hand_qty);
      const reserved = this.toSafeQty(row.reserved_qty ?? 0);
      const reservations = this.normalizeReservations(row.reservations);
      const allocation = this.readAllocation(allocationSnap);
      const cap = reservationCapForLine({
        allocation,
        orderReservedQty: this.orderReservationQty(reservations, input.orderId, input.orderItemId),
        docReservedQty: reserved,
        docOnHandQty: Math.max(onHand, reserved),
      });
      const releasedQty = Math.min(qty, cap);
      const nextReserved = Math.max(0, reserved - releasedQty);
      const nextAvailable = Math.max(0, onHand - nextReserved - this.heldQty(row));
      const nextReservations = this.removeOrderReservation(reservations, input.orderId, input.orderItemId, releasedQty);
      const nowIso = new Date().toISOString();
      tx.update(ref, {
        reserved_qty: nextReserved,
        available_qty: nextAvailable,
        reservations: nextReservations,
        updated_at: serverTimestamp(),
        idempotency_keys: this.withIdempotency(row.idempotency_keys || {}, idKey, nowIso),
      });
      this.writeMovement(tx, idKey, row.business_id, inventoryId, "release", {
        available: releasedQty,
        reserved: -releasedQty,
      }, { orderId: input.orderId, orderItemId: input.orderItemId }, { requested_qty: qty, shortfall_qty: qty - releasedQty });
      if (allocation && releasedQty > 0) {
        this.writeAllocation(tx, allocationRef, applyAllocationRelease(allocation, releasedQty, idKey), false);
      }
      return { inventoryId, requested: qty, applied: releasedQty, shortfall: qty - releasedQty, skipped: false };
    });

    if (options.refreshCache !== false) {
      await this.refreshCacheAfterMutation();
    }
    return result;
  }

  /**
   * Consume en la entrega lo apartado por UNA línea. Nunca toma la reserva de otro pedido
   * ni lo disponible: si la línea no tiene apartado suficiente, el faltante queda en el
   * movimiento (`shortfall_qty`) para revisión, en lugar de descontar piezas de otra clienta.
   */
  async consumeOnDelivery(input: ConsumeOnDeliveryInput, options: InventoryMutationOptions = {}): Promise<InventoryLineMutationResult> {
    const inventoryId = (input.sku || "").trim();
    if (!inventoryId) throw new Error("sku requerido para consumo en entrega");
    const qty = this.toSafeQty(input.qty);
    const idKey = this.safeIdempotencyKey(input.idempotencyKey);
    const ref = doc(this.colRef, inventoryId);
    const allocationRef = this.allocationRef(input.orderId, input.orderItemId, inventoryId);

    const result = await runTransaction(FIRESTORE, async (tx): Promise<InventoryLineMutationResult> => {
      const [snap, allocationSnap] = await Promise.all([tx.get(ref), tx.get(allocationRef)]);
      if (!snap.exists()) return { inventoryId, requested: qty, applied: 0, shortfall: qty, skipped: true };
      const row = this.normalizeItem(snap.data() as Partial<InventoryItem>, snap.id);
      if (row.idempotency_keys?.[idKey]) return { inventoryId, requested: qty, applied: 0, shortfall: 0, skipped: true };

      const onHand = this.toSafeQty(row.on_hand_qty);
      const reserved = this.toSafeQty(row.reserved_qty ?? 0);
      const reservations = this.normalizeReservations(row.reservations);
      const allocation = this.readAllocation(allocationSnap);
      const cap = reservationCapForLine({
        allocation,
        orderReservedQty: this.orderReservationQty(reservations, input.orderId, input.orderItemId),
        docReservedQty: reserved,
        docOnHandQty: onHand,
      });
      const lineQty = input.lineQty === undefined ? null : this.toSafeQty(input.lineQty);
      const requestedQty = allocation && lineQty !== null ? Math.min(qty, Math.max(0, lineQty - allocation.delivered_qty)) : qty;
      const consumedQty = Math.min(requestedQty, cap);
      const nextOnHand = Math.max(0, onHand - consumedQty);
      const nextReserved = Math.max(0, reserved - consumedQty);
      const nextAvailable = Math.max(0, nextOnHand - nextReserved - this.heldQty(row));
      const nextReservations = this.removeOrderReservation(reservations, input.orderId, input.orderItemId, consumedQty);
      const nowIso = new Date().toISOString();
      tx.update(ref, {
        on_hand_qty: nextOnHand,
        reserved_qty: nextReserved,
        available_qty: nextAvailable,
        reservations: nextReservations,
        updated_at: serverTimestamp(),
        idempotency_keys: this.withIdempotency(row.idempotency_keys || {}, idKey, nowIso),
      });
      this.writeMovement(tx, idKey, row.business_id, inventoryId, "sale", {
        onHand: -consumedQty,
        reserved: -consumedQty,
      }, { orderId: input.orderId, orderItemId: input.orderItemId }, { requested_qty: requestedQty, shortfall_qty: requestedQty - consumedQty });
      if (allocation && consumedQty > 0) {
        this.writeAllocation(tx, allocationRef, applyAllocationConsume(allocation, consumedQty, idKey), false);
      }
      return { inventoryId, requested: requestedQty, applied: consumedQty, shortfall: requestedQty - consumedQty, skipped: false };
    });

    if (options.refreshCache !== false) {
      await this.reloadAfterMutation();
    }
    return result;
  }

  async receiveInbound(input: ReceiveInboundInput, options: InventoryMutationOptions = {}): Promise<void> {
    const inventoryId = (input.sku || "").trim();
    if (!inventoryId) throw new Error("sku requerido para recepción");
    const qty = this.toSafeQty(input.qty);
    const incomingUnitPrice = this.toSafePrice(input.unit_price);
    const receiptReason = String(input.receipt_reason || "").trim() || `Recepción proveedor ${input.supplierOperationId}`;
    const receiptNotes = String(input.notes || "").trim() || `Alta automática desde proveedor (${input.supplierOperationId}).`;
    const idKey = this.safeIdempotencyKey(input.idempotencyKey);
    const ref = doc(this.colRef, inventoryId);
    const reserve = input.reserveFor && this.toSafeQty(input.reserveFor.qty) > 0 ? input.reserveFor : null;
    const reserveKey = reserve ? this.safeIdempotencyKey(reserve.idempotencyKey) : null;
    const allocationRef = reserve ? this.allocationRef(reserve.orderId, reserve.orderItemId, inventoryId) : null;

    await runTransaction(FIRESTORE, async (tx) => {
      const [snap, allocationSnap] = await Promise.all([
        tx.get(ref),
        allocationRef ? tx.get(allocationRef) : Promise.resolve(null),
      ]);
      const nowIso = new Date().toISOString();
      const existing = snap.exists() ? this.normalizeItem(snap.data() as Partial<InventoryItem>, snap.id) : null;
      const idMap = existing?.idempotency_keys || {};
      // Cada parte conserva su propia llave: un intento anterior que solo alcanzó a
      // ingresar (flujo previo de dos pasos) completa la reserva sin volver a ingresar.
      const applyInbound = !idMap[idKey] && qty > 0;
      const applyReserve = !!reserve && !!reserveKey && !idMap[reserveKey];
      if (existing && !applyInbound && !applyReserve) return;
      if (reserve) await this.checkLinkedReceipt(tx, reserve.orderId, reserve.allocation);

      const businessId = existing?.business_id || normalizeBusinessId(input.business_id || this.businessScope.writeBusinessId());
      const onHand = (existing ? this.toSafeQty(existing.on_hand_qty) : 0) + (applyInbound ? qty : 0);
      let reserved = existing ? this.toSafeQty(existing.reserved_qty ?? 0) : 0;
      const inReview = existing ? this.toSafeQty(existing.in_review_qty ?? 0) : 0;
      const damaged = existing ? this.toSafeQty(existing.damaged_qty ?? 0) : 0;
      let reservations = existing ? this.normalizeReservations(existing.reservations) : {};
      let nextIdMap = applyInbound || !existing ? this.withIdempotency(idMap, idKey, nowIso) : idMap;
      let reserveQty = 0;
      if (applyReserve && reserve && reserveKey) {
        reserveQty = this.toSafeQty(reserve.qty);
        const availableBefore = Math.max(0, onHand - reserved - inReview - damaged);
        if (reserveQty > availableBefore) {
          throw new InventoryStockInsufficientError(inventoryId, availableBefore, reserveQty);
        }
        reserved += reserveQty;
        reservations = this.addReservation(reservations, reserve.orderId, reserveQty);
        nextIdMap = this.withIdempotency(nextIdMap, reserveKey, nowIso);
      }
      const available = Math.max(0, onHand - reserved - inReview - damaged);

      if (!existing) {
        const created: InventoryItem = {
          inventory_id: inventoryId,
          business_id: businessId,
          title: (input.title || "Producto sin nombre").trim(),
          sku: inventoryId,
          product_id: input.product_id || null,
          variant_id: input.variant_id || null,
          category_hint: null,
          supplier_id: input.supplier_id ?? null,
          variant_name: input.variant_name ?? null,
          color_name: input.color_name ?? null,
          size_label: null,
          on_hand_qty: onHand,
          reserved_qty: reserved,
          available_qty: available,
          unit_price: incomingUnitPrice,
          notes: receiptNotes,
          image_urls: input.image_url ? [input.image_url] : [],
          source_reason: "ajuste_manual",
          reservations,
          created_at: nowIso,
          updated_at: nowIso,
          idempotency_keys: nextIdMap,
        };
        tx.set(ref, { ...created, created_at: serverTimestamp(), updated_at: serverTimestamp() }, { merge: true });
      } else {
        tx.update(ref, {
          product_id: existing.product_id || input.product_id || null,
          variant_id: existing.variant_id || input.variant_id || null,
          unit_price: existing.unit_price ?? incomingUnitPrice,
          on_hand_qty: onHand,
          reserved_qty: reserved,
          available_qty: available,
          reservations,
          updated_at: serverTimestamp(),
          idempotency_keys: nextIdMap,
        });
      }
      if (applyInbound) {
        this.writeMovement(tx, idKey, businessId, inventoryId, "receipt", {
          onHand: qty,
          available: qty,
        }, { reason: receiptReason });
      }
      if (applyReserve && reserve && reserveKey && allocationRef) {
        this.writeMovement(tx, reserveKey, businessId, inventoryId, "reserve", {
          available: -reserveQty,
          reserved: reserveQty,
        }, { orderId: reserve.orderId, orderItemId: reserve.orderItemId });
        const allocation = this.readAllocation(allocationSnap) || emptyAllocation({
          businessId,
          orderId: reserve.orderId,
          orderItemId: reserve.orderItemId,
          inventoryId,
          meta: reserve.allocation,
        });
        this.writeAllocation(tx, allocationRef, applyAllocationReserve(allocation, reserveQty, reserveKey), !allocationSnap?.exists());
      }
    });

    if (options.refreshCache !== false) {
      await this.refreshCacheAfterMutation();
    }
  }

  /** Asignaciones de un pedido (una consulta acotada; no descarga el inventario completo). */
  async loadAllocationsForOrder(orderId: string, businessId: BusinessId): Promise<InventoryAllocation[]> {
    const target = String(orderId || "").trim();
    if (!target) return [];
    const snap = await getDocs(query(
      this.allocationsColRef,
      where("business_id", "==", normalizeBusinessId(businessId)),
      where("order_id", "==", target),
    ));
    return snap.docs
      .map((entry) => normalizeAllocation(entry.id, entry.data() as Record<string, unknown>))
      .filter((row): row is InventoryAllocation => !!row);
  }

  /**
   * Comprueba EN EL SERVIDOR que cada movimiento quedó aplicado: su llave de idempotencia
   * está en el documento de inventario (se escribe en la misma transacción que la mutación).
   * Un documento que no existe no puede tener movimiento: cuenta como `absent`, no como
   * faltante de verificación. Lee una vez cada documento distinto (FIX 03B-1.1).
   */
  async verifyAppliedKeys(entries: ReadonlyArray<{ inventoryId: string; key: string }>): Promise<{ verified: number; missing: string[]; absent: string[] }> {
    const byInventory = new Map<string, string[]>();
    for (const entry of entries) {
      const inventoryId = String(entry.inventoryId || "").trim();
      if (!inventoryId) continue;
      byInventory.set(inventoryId, [...(byInventory.get(inventoryId) || []), this.safeIdempotencyKey(entry.key)]);
    }
    const result = { verified: 0, missing: [] as string[], absent: [] as string[] };
    for (const [inventoryId, keys] of byInventory) {
      const snap = await getDocFromServer(doc(this.colRef, inventoryId));
      if (!snap.exists()) {
        result.absent.push(inventoryId);
        continue;
      }
      const applied = this.normalizeIdempotencyMap((snap.data() as Record<string, unknown>)["idempotency_keys"]);
      for (const key of keys) {
        if (applied[key]) result.verified += 1;
        else result.missing.push(`${inventoryId}:${key}`);
      }
    }
    return result;
  }

  /** Recarga la caché tras una mutación hecha por otro servicio (devoluciones). */
  refreshAfterExternalMutation(): Promise<void> {
    return this.refreshCacheAfterMutation();
  }

  async receiveReturn(input: ReceiveReturnInput): Promise<void> {
    const inventoryId = (input.inventoryId || "").trim();
    if (!inventoryId) throw new Error("inventoryId requerido para devolución");
    const qty = this.toSafeQty(input.qty);
    if (qty <= 0) throw new Error("Cantidad de devolución inválida");
    const idKey = this.safeIdempotencyKey(input.idempotencyKey);
    const ref = doc(this.colRef, inventoryId);

    await runTransaction(FIRESTORE, async (tx) => {
      const snap = await tx.get(ref);
      const nowIso = new Date().toISOString();

      if (!snap.exists()) {
        const created: InventoryItem = {
          inventory_id: inventoryId,
          business_id: normalizeBusinessId(input.business_id || this.businessScope.writeBusinessId()),
          title: (input.title || "Producto devuelto").trim(),
          sku: (input.sku || inventoryId).trim(),
          product_id: input.product_id || null,
          variant_id: input.variant_id || null,
          category_hint: input.category_hint || null,
          supplier_id: input.supplier_id ?? null,
          variant_name: input.variant_name ?? null,
          color_name: input.color_name ?? null,
          size_label: input.size_label ?? null,
          on_hand_qty: qty,
          reserved_qty: 0,
          available_qty: qty,
          unit_price: this.toSafePrice(input.unit_price),
          notes: input.notes || `Alta automática por devolución ${input.returnId}.`,
          image_urls: input.image_url ? [input.image_url] : [],
          source_reason: "devolucion",
          reservations: {},
          created_at: nowIso,
          updated_at: nowIso,
          idempotency_keys: this.withIdempotency({}, idKey, nowIso),
        };
        tx.set(ref, { ...created, created_at: serverTimestamp(), updated_at: serverTimestamp() }, { merge: true });
        this.writeMovement(tx, idKey, created.business_id, inventoryId, "return", {
          onHand: qty,
          available: qty,
        }, { orderId: input.orderId, orderItemId: input.orderItemId, returnId: input.returnId, reason: input.notes || null });
        return;
      }

      const row = this.normalizeItem(snap.data() as Partial<InventoryItem>, snap.id);
      if (row.idempotency_keys?.[idKey]) return;
      const onHand = this.toSafeQty(row.on_hand_qty);
      const reserved = this.toSafeQty(row.reserved_qty ?? 0);
      const nextOnHand = onHand + qty;
      const nextAvailable = Math.max(0, nextOnHand - reserved);
      tx.update(ref, {
        product_id: row.product_id || input.product_id || null,
        variant_id: row.variant_id || input.variant_id || null,
        on_hand_qty: nextOnHand,
        reserved_qty: reserved,
        available_qty: nextAvailable,
        source_reason: row.source_reason || "devolucion",
        updated_at: serverTimestamp(),
        idempotency_keys: this.withIdempotency(row.idempotency_keys || {}, idKey, nowIso),
      });
      this.writeMovement(tx, idKey, row.business_id, inventoryId, "return", {
        onHand: qty,
        available: qty,
      }, { orderId: input.orderId, orderItemId: input.orderItemId, returnId: input.returnId, reason: input.notes || null });
    });

    await this.reloadAfterMutation();
  }

  async scrapDamaged(itemId: string, qty: number, reason: string): Promise<void> {
    const safeQty = this.toSafeQty(qty);
    if (safeQty <= 0) throw new Error("Cantidad de baja inválida.");
    const ref = doc(this.colRef, itemId);
    const movementId = `scrap_${itemId}_${Date.now()}`;
    await runTransaction(FIRESTORE, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error("Artículo no encontrado.");
      const row = this.normalizeItem(snap.data() as Partial<InventoryItem>, snap.id);
      const damaged = this.toSafeQty(row.damaged_qty || 0);
      if (safeQty > damaged) throw new Error(`Sólo hay ${damaged} pieza(s) dañadas.`);
      const onHand = this.toSafeQty(row.on_hand_qty ?? 0);
      tx.update(ref, {
        on_hand_qty: Math.max(0, onHand - safeQty),
        damaged_qty: damaged - safeQty,
        updated_at: serverTimestamp(),
      });
      this.writeMovement(tx, movementId, row.business_id, itemId, "scrap", {
        onHand: -safeQty,
        damaged: -safeQty,
      }, { reason: (reason || "Baja de mercancía dañada").trim() });
    });
    await this.reloadAfterMutation();
  }

  generateSku(title: string): string {
    const base = this.slugify(title).slice(0, 8).toUpperCase() || "INV";
    const suffix = Math.random().toString(36).slice(2, 6).toUpperCase();
    return `INV-${base}-${suffix}`;
  }

  private normalizeItem(data: Partial<InventoryItem> & LegacyInventoryFields, fallbackId: string): InventoryItem {
    const title = (data.title || "Producto sin nombre").trim();
    const { onHand, reserved, inReview, damaged } = readInventoryQuantities(data as Record<string, unknown>);
    const available = data.available_qty !== undefined && data.available_qty !== null
      ? this.toSafeQty(data.available_qty)
      : this.toSafeQty(onHand - reserved - inReview - damaged);

    return {
      inventory_id: data.inventory_id || fallbackId,
      business_id: normalizeBusinessId(data.business_id),
      title,
      sku: (data.sku || this.generateSku(title)).trim(),
      product_id: data.product_id || null,
      variant_id: data.variant_id || null,
      category_hint: data.category_hint || null,
      supplier_id: data.supplier_id || null,
      variant_name: data.variant_name || null,
      color_name: data.color_name || null,
      size_label: data.size_label || null,
      on_hand_qty: onHand,
      reserved_qty: reserved,
      available_qty: available,
      in_review_qty: inReview,
      damaged_qty: damaged,
      min_stock: this.toSafeQty(data.min_stock ?? 0),
      max_stock: this.toSafeQty(data.max_stock ?? 0),
      supplier_lead_days: this.toSafeQty(data.supplier_lead_days ?? 0),
      unit_price: this.toSafePrice(data.unit_price),
      notes: data.notes || null,
      image_urls: Array.isArray(data.image_urls) ? data.image_urls.filter(Boolean) : [],
      source_reason: data.source_reason || "devolucion",
      reservations: this.normalizeReservations(data.reservations),
      idempotency_keys: this.normalizeIdempotencyMap(data.idempotency_keys),
      created_at: data.created_at,
      updated_at: data.updated_at,
    };
  }

  private toMillis(value: unknown): number {
    if (!value) return 0;
    if (value instanceof Date) return value.getTime();
    if (typeof value === "object" && value !== null && typeof (value as { toMillis?: unknown }).toMillis === "function") {
      return ((value as { toMillis: () => number }).toMillis());
    }
    const parsed = new Date(String(value));
    return Number.isNaN(parsed.getTime()) ? 0 : parsed.getTime();
  }

  private normalizeMovement(id: string, data: Record<string, unknown>): InventoryMovement {
    return {
      movement_id: String(data["movement_id"] || id),
      business_id: normalizeBusinessId(data["business_id"]),
      inventory_id: String(data["inventory_id"] || ""),
      type: this.normalizeMovementType(data["type"]),
      delta_on_hand: Number(data["delta_on_hand"] || 0),
      delta_available: Number(data["delta_available"] || 0),
      delta_reserved: Number(data["delta_reserved"] || 0),
      delta_in_review: Number(data["delta_in_review"] || 0),
      delta_damaged: Number(data["delta_damaged"] || 0),
      write_off_amount: Number(data["write_off_amount"] || 0),
      order_id: this.optionalText(data["order_id"]),
      order_item_id: this.optionalText(data["order_item_id"]),
      return_id: this.optionalText(data["return_id"]),
      reason: this.optionalText(data["reason"]),
      actor: this.optionalText(data["actor"]),
      idempotency_key: String(data["idempotency_key"] || id),
      created_at: data["created_at"] ?? null,
    };
  }

  private writeMovement(
    tx: Transaction,
    movementId: string,
    businessId: BusinessId,
    inventoryId: string,
    type: InventoryMovementType,
    delta: { onHand?: number; available?: number; reserved?: number; inReview?: number; damaged?: number },
    refs: { orderId?: string | null; orderItemId?: string | null; returnId?: string | null; reason?: string | null; actor?: string | null } = {},
    extra: Record<string, number> = {},
  ): void {
    const safeMovementId = this.safeIdempotencyKey(movementId);
    tx.set(doc(this.movementsColRef, safeMovementId), {
      movement_id: safeMovementId,
      business_id: businessId,
      inventory_id: inventoryId,
      type,
      delta_on_hand: Number(delta.onHand || 0),
      delta_available: Number(delta.available || 0),
      delta_reserved: Number(delta.reserved || 0),
      delta_in_review: Number(delta.inReview || 0),
      delta_damaged: Number(delta.damaged || 0),
      order_id: refs.orderId || null,
      order_item_id: refs.orderItemId || null,
      return_id: refs.returnId || null,
      reason: refs.reason || null,
      actor: refs.actor || null,
      idempotency_key: safeMovementId,
      ...extra,
      created_at: serverTimestamp(),
    });
  }

  /** Piezas en existencia que no se pueden vender: en revisión o dañadas. */
  private heldQty(row: InventoryItem): number {
    return this.toSafeQty(row.in_review_qty ?? 0) + this.toSafeQty(row.damaged_qty ?? 0);
  }

  private allocationRef(orderId: string, orderItemId: string, inventoryId: string) {
    return doc(this.allocationsColRef, allocationDocId(orderId, orderItemId || "sin-linea", inventoryId));
  }

  private readAllocation(snap: { exists(): boolean; id: string; data(): unknown } | null): InventoryAllocation | null {
    if (!snap || !snap.exists()) return null;
    return normalizeAllocation(snap.id, snap.data() as Record<string, unknown>);
  }

  private writeAllocation(
    tx: Transaction,
    ref: ReturnType<InventoryService["allocationRef"]>,
    allocation: InventoryAllocation,
    isNew: boolean,
  ): void {
    const { created_at: _createdAt, updated_at: _updatedAt, ...rest } = allocation;
    tx.set(ref, {
      ...rest,
      allocation_id: ref.id,
      ...(isNew ? { created_at: serverTimestamp() } : {}),
      updated_at: serverTimestamp(),
    }, { merge: true });
  }

  /**
   * Reserva viva del pedido en un documento. Las reservas se guardan por pedido
   * (`reservations[orderId]`); versiones anteriores también usaron `orderId:itemId`.
   */
  private orderReservationQty(reservations: Record<string, InventoryReservation>, orderId: string, orderItemId: string): number {
    return [orderId, `${orderId}:${orderItemId}`].reduce((sum, key) => {
      const row = reservations[key];
      return row && row.status === "reserved" ? sum + this.toSafeQty(row.qty) : sum;
    }, 0);
  }

  private removeOrderReservation(
    reservations: Record<string, InventoryReservation>,
    orderId: string,
    orderItemId: string,
    qty: number,
  ): Record<string, InventoryReservation> {
    let remaining = this.toSafeQty(qty);
    let next = reservations;
    for (const key of [orderId, `${orderId}:${orderItemId}`]) {
      if (remaining <= 0) break;
      const take = Math.min(this.toSafeQty(next[key]?.qty), remaining);
      if (take <= 0) continue;
      next = this.removeReservation(next, key, take);
      remaining -= take;
    }
    return next;
  }

  private normalizeMovementType(value: unknown): InventoryMovementType {
    const normalized = String(value || "adjustment") as InventoryMovementType;
    const valid: InventoryMovementType[] = ["receipt", "reserve", "release", "sale", "return", "quality_approve", "damage", "scrap", "adjustment"];
    return valid.includes(normalized) ? normalized : "adjustment";
  }

  private optionalText(value: unknown): string | null {
    const text = String(value ?? "").trim();
    return text || null;
  }

  private buildInventoryId(title: string): string {
    const base = this.slugify(title) || "inventario";
    const suffix = Date.now().toString(36);
    return `${base}-${suffix}`;
  }

  private slugify(value: string): string {
    return String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  }

  private toSafeQty(value: unknown): number {
    const n = typeof value === "number" ? value : Number(value || 0);
    if (!Number.isFinite(n)) return 0;
    return Math.max(0, Math.round(n));
  }

  private toSafePrice(value: unknown): number | null {
    if (value === null || value === undefined || value === "") return null;
    const n = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(n)) return null;
    return Math.max(0, Number(n.toFixed(2)));
  }

  private safeIdempotencyKey(raw: string): string {
    return String(raw || "")
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .slice(0, 120);
  }

  private reloadAfterMutation(): Promise<void> {
    return this.loadFromFirestore({ includeMovements: this.movementsRequested });
  }

  private async refreshCacheAfterMutation(): Promise<void> {
    // La transacción ya fue confirmada. Una falla de lectura posterior no debe
    // reportar la mutación como fallida ni disparar una compensación incorrecta.
    await this.reloadAfterMutation().catch(() => undefined);
  }

  private withIdempotency(source: Record<string, string>, key: string | null, nowIso: string): Record<string, string> {
    if (!key) return source;
    return {
      ...source,
      [key]: nowIso,
    };
  }

  private normalizeIdempotencyMap(value: unknown): Record<string, string> {
    if (!value || typeof value !== "object") return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (!k) continue;
      if (typeof v === "string") out[k] = v;
      else if (v instanceof Timestamp) out[k] = v.toDate().toISOString();
      else out[k] = String(v);
    }
    return out;
  }

  private normalizeReservations(value: unknown): Record<string, InventoryReservation> {
    if (!value || typeof value !== "object") return {};
    const out: Record<string, InventoryReservation> = {};
    for (const [orderId, raw] of Object.entries(value as Record<string, unknown>)) {
      if (!orderId || !raw || typeof raw !== "object") continue;
      const row = raw as Record<string, unknown>;
      const qty = this.toSafeQty(row["qty"]);
      if (qty <= 0) continue;
      const statusRaw = String(row["status"] || "reserved");
      const status: "reserved" | "released" | "consumed" =
        statusRaw === "released" || statusRaw === "consumed" ? statusRaw : "reserved";
      out[orderId] = {
        qty,
        order_number: String(row["order_number"] || orderId),
        status,
        updated_at: String(row["updated_at"] || new Date().toISOString()),
      };
    }
    return out;
  }

  private addReservation(
    source: Record<string, InventoryReservation>,
    orderId: string,
    qty: number,
  ): Record<string, InventoryReservation> {
    const key = (orderId || "").trim();
    if (!key || qty <= 0) return source;
    const nowIso = new Date().toISOString();
    const current = source[key];
    return {
      ...source,
      [key]: {
        qty: this.toSafeQty((current?.qty || 0) + qty),
        order_number: current?.order_number || key,
        status: "reserved",
        updated_at: nowIso,
      },
    };
  }

  private removeReservation(
    source: Record<string, InventoryReservation>,
    orderId: string,
    qty: number,
  ): Record<string, InventoryReservation> {
    const key = (orderId || "").trim();
    if (!key || qty <= 0) return source;
    const current = source[key];
    if (!current) return source;
    const remaining = this.toSafeQty(current.qty - qty);
    if (remaining <= 0) {
      const clone = { ...source };
      delete clone[key];
      return clone;
    }
    return {
      ...source,
      [key]: {
        ...current,
        qty: remaining,
        status: "reserved",
        updated_at: new Date().toISOString(),
      },
    };
  }
}
