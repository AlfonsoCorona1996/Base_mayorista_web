# Base Mayorista AI en desarrollo local

1. Inicia la API experimental del observador TEST en el backend, en el puerto local 4317. El proxy de Angular dirige allí las solicitudes de esta sección.
2. Ejecuta `npm run start:ai` en este frontend. Este perfil local activa el feature flag `observerAi`. El inicio habitual y el build de producción lo mantienen deshabilitado por defecto.
3. Inicia sesión con Firebase, selecciona el negocio **Base Mayorista** y abre **Operaciones → Base Mayorista AI** o `/main/ai`. Se requiere una cuenta superadministradora activa con membresía habilitada en ese negocio. La suplantación y el alcance combinado impiden el acceso a la consola.
4. En **Publicaciones**, abre la ficha para revisar los mensajes y ampliar las fotografías. En **Solicitudes**, revisa el vínculo del producto y los motivos pendientes. Puedes corregir los campos antes de confirmar o rechazar. Al guardar, la pantalla muestra el folio de revisión y vuelve a consultar el consolidado preliminar.

La configuración de producción mantiene la sección deshabilitada. Storybook incluye ejemplos sintéticos del componente para probar su presentación.
