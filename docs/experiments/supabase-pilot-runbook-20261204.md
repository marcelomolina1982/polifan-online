# Piloto de tráfico — Gestión Polifan — 4 de diciembre de 2026
Estado: preparación, NO instalado. No ejecutar en producción sin autorización.
## Alcance
Solo dos lecturas nuevas: get_v2_sections_delta_lab y get_web_request_preflight_lab.
No cambiar funciones de guardado, pedidos, stock, catálogo, imágenes, triggers ni plan.
La lista de administradores queda vacía al instalar; el cliente actual ignora ambas funciones.
## Preflight de producción (solo lectura)
Comprobado: schema polifan_pilot_private y los dos nombres RPC disponibles, rol autenticado tiene USAGE en public/auth y EXECUTE en auth.uid y el lector actual. Comparar huellas antes de instalar y después.
- get_v2_sections: 566c4891c957f409489854f47c652f91
- get_v2_section_revisions: 87163f0e69b71819dcd0d6d819c445c8
- patch_v2_sections_cas: 91fd9bfa5b923cc888cd5b9bf2884e5e
- confirm_web_request_atomic: f612f839d03587efbaa58cf36d5e4e40
Si una huella cambió, detenerse y revisar compatibilidad.
## Activación
1. Tras aprobación y éxito del ensayo exacto, instalar el candidato en una transacción corta con lock_timeout y statement_timeout; sin modificar objetos previos. Comprobar grants y lista vacía. No activar si el usuario normal tiene errores.
2. Confirmar manualmente la identidad del administrador existente, inscribir solo esa identidad. Nunca habilitar usuarios por el mero hecho de estar autenticados.
3. Usar el cliente experimental únicamente en localhost con VITE_SECTION_DELTA_LAB=1 y sesión real; no publicar como app principal. Navegar dos veces a la misma sección, verificar conteos y contenido visible. Para solicitudes web, ensayar únicamente la lectura primero, sin confirmar pedidos ficticios. Los guardados siguen por rutas existentes.
4. Registrar tamaño UTF-8 del JSON recibido, latencia y código de estado de cada consulta; no guardar contenido, datos personales, tokens ni claves. Comparar solicitudes equivalentes, primera carga vs repetición, cambios reales y cambios de sesión. Evitar ciclos de prueba intensivos. El tamaño JSON NO es consumo facturado ni tamaño HTTP comprimido. Comparar egress cached/uncached en dashboard durante varios días antes de ampliar el piloto.
## Detención y reversión
Cerrar la aplicación experimental y desactivar la variable local; volver al cliente operativo normal. Revocar solo el administrador piloto. Comprobar funciones antiguas sin cambios y retirar exclusivamente los objetos nuevos si corresponde. Nunca usar DROP CASCADE. No borrar ninguna copia de imágenes.
## Criterios
Sin errores de permisos, pedidos/stock intactos, sin falsas confirmaciones ni duplicados, lectura selectiva coherente, menor egress observado, latencia aceptable. Si falla, volver al cliente original. No cancelar Pro hasta verificar cuotas mensuales.
