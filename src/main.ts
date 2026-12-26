import { markBoot } from "./app/core/boot-trace";
import { bootstrapApplication } from "@angular/platform-browser";
import { appConfig } from "./app/app.config";
import { App } from "./app/app";
import { provideFirebaseCore } from "./app/core/firebase.providers";

markBoot("main");
bootstrapApplication(App, {
  providers: [
    ...appConfig.providers,
    provideFirebaseCore(),
  ],
}).catch((err) => {
  markBoot("bootstrap_error");
  console.error(err);
});
