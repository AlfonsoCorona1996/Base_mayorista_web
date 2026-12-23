import { enableNetwork } from "firebase/firestore";
import { FIRESTORE } from "./firebase.providers";

/** El SDK gestiona la conexión compartida. Cambiar de pestaña no es perder la red. */
export function initFirestoreConnectivityResume(
  resume: () => Promise<void> = () => enableNetwork(FIRESTORE),
): () => void {
  if (typeof window === "undefined") return () => undefined;
  let pending = false;
  const online = async () => {
    if (pending) return;
    pending = true;
    try {
      await resume();
    } catch (error) {
      console.warn("No se pudo reactivar Firestore:", error);
    } finally {
      pending = false;
    }
  };
  window.addEventListener("online", online);
  return () => window.removeEventListener("online", online);
}
