import { markBoot } from "./core/boot-trace";
import { exhaustMap, fromEvent, throttleTime } from 'rxjs';
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { Component, signal, ChangeDetectionStrategy, inject } from '@angular/core';
import { NavigationCancel, NavigationCancellationCode, NavigationEnd, NavigationError, Router, RouterOutlet } from '@angular/router';
import { SwUpdate } from '@angular/service-worker';
import { filter, take } from 'rxjs';
import { PerfMetricsService } from "./core/perf-metrics.service";
import { initFirestoreConnectivityResume } from "./core/firestore-connectivity";
import { bootedOnLightweightPublicPath } from "./core/public-landing";

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-root',
   standalone: true,
  imports: [RouterOutlet],
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App {
  private readonly router = inject(Router);
  private readonly swUpdate = inject(SwUpdate, { optional: true });

  constructor() {
    markBoot("angular");
    if (!bootedOnLightweightPublicPath()) {
      initFirestoreConnectivityResume();
    }
    const perf = inject(PerfMetricsService);
    const bootStart = perf.now();
    this.setupServiceWorkerUpdates();
    this.router.events
      .pipe(
        filter((event): event is NavigationEnd | NavigationCancel | NavigationError =>
          event instanceof NavigationEnd || event instanceof NavigationError ||
          (event instanceof NavigationCancel && event.code !== NavigationCancellationCode.Redirect &&
            event.code !== NavigationCancellationCode.SupersededByNewNavigation)),
        take(1),
      )
      .subscribe(event => {
        if (event instanceof NavigationEnd) {
          markBoot("navigation");
          this.dismissBootSkeleton();
          if (!/^\/main\/dashboard\/?(?:[?#;]|$)/.test(event.urlAfterRedirects)) markBoot("ready");
        } else {
          markBoot("navigation_error");
          const notice = document.getElementById("boot-recovery");
          if (notice) {
            notice.hidden = false;
            const message = notice.querySelector("p");
            if (message) message.textContent = "No se pudo abrir la página. Comprueba tu conexión e inténtalo de nuevo.";
          }
        }
        perf.record("boot_navigation_ms", bootStart, { result: event instanceof NavigationEnd ? "success" : "error" });
      });
  }
  protected readonly title = signal('admin-web');

  /** Una actualización queda lista para la siguiente navegación de documento.
   * Al cambiar a WhatsApp o a otra pestaña se conserva el formulario en curso. */
  private setupServiceWorkerUpdates(): void {
    const updates = this.swUpdate;
    if (!updates?.isEnabled || typeof document === "undefined") return;
    fromEvent(document, "visibilitychange").pipe(
      filter(() => document.visibilityState === "visible"),
      throttleTime(60_000),
      exhaustMap(() => updates.checkForUpdate().catch(() => false)),
      takeUntilDestroyed(),
    ).subscribe();
  }

  /** Retira el esqueleto al completar la navegación, incluidas las redirecciones. */
  private dismissBootSkeleton(): void {
    document.getElementById('boot-recovery')?.remove();
    const el = document.getElementById('app-shell-skeleton');
    if (!el) return;
    el.classList.add('is-leaving');
    const remove = () => el.remove();
    el.addEventListener('transitionend', remove, { once: true });
    setTimeout(remove, 400);
  }
}
