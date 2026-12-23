import { initFirestoreConnectivityResume } from "./firestore-connectivity";

describe("Conectividad entre pestañas", () => {
  it("ignora seis alternancias de foco y agrupa eventos online concurrentes", async () => {
    const resume = jasmine.createSpy("resume").and.resolveTo();
    const stop = initFirestoreConnectivityResume(resume);
    try {
      for (let i = 0; i < 6; i++) {
        window.dispatchEvent(new Event("focus"));
        document.dispatchEvent(new Event("visibilitychange"));
      }
      expect(resume).not.toHaveBeenCalled();
      window.dispatchEvent(new Event("online"));
      window.dispatchEvent(new Event("online"));
      expect(resume).toHaveBeenCalledTimes(1);
      await Promise.resolve();
      window.dispatchEvent(new Event("online"));
      expect(resume).toHaveBeenCalledTimes(2);
    } finally {
      stop();
    }
  });
});
