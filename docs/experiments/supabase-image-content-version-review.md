# Protocolo experimental de versionado por contenido (NO aplicar)
Auditoría 2026-12-03. Sustituye la propuesta de timestamps del documento anterior.
No contiene migraciones ejecutables, datos privados ni credenciales.

## Diseño propuesto
1. Mantener las 168 imágenes y sus claves actuales. El hash en public_catalog_items no
   es autoritativo: 132 son MD5 de cadena vacía; las otras 36 coinciden con la imagen.
2. Evaluar en PostgreSQL aislado un campo content_hash en catalog_product_images.
   Usar encode(sha256(convert_to(image,'UTF8')),'hex') al escribir bytes diferentes.
   No usar una expresión calculada sobre los 37 MB de imágenes por cada visita.
   convert_to es STABLE, no IMMUTABLE: no usarlo como expresión de columna generada.
   Diseñar trigger con permisos invocador y backfill comprobado, sin ampliar grants.
   Verificar clientes que usan select('*'), tiempo de bloqueo y volumen WAL antes de DDL.
3. Publicar v=h-<digest> desde la versión de la tabla de imágenes, no la del producto.
   Conservar contrato JSON, IDs, precio, orden, rutas y permisos.
4. En la Edge Function, si GET necesita cuerpo, seleccionar image y content_hash de
   la misma fila en una consulta y recalcular la política con ese snapshot.
   Las consultas de HEAD/304 pueden utilizar solo metadatos de una fila consistente.
   Un enlace antiguo devuelve la imagen vigente sin cachear; no certificar
   respuestas inmutables si el hash solicitado no coincide con el cuerpo.
   Las respuestas que ya estaban cacheadas por la política anterior no se pueden
   invalidar retroactivamente desde este cambio.
5. Desplegar primero el lector compatible con enlaces antiguos y nuevos, luego
   cambiar el catálogo. En caso de problema revertir primero el catálogo y luego
   el lector. No eliminar el campo auxiliar ni imágenes como parte de rollback.
6. Medir tráfico real, 200/304, bytes y errores 404/503 antes de activar y después.
   No asumir que Cache-Control implica CDN HIT. No cancelar Pro por simulaciones.

## Verificación real de solo lectura
168 filas de imagen; 168 hashes SHA-256 distintos y válidos. 0 diferencias entre
la conversión UTF8 y el cast para imágenes actuales. PRIMARY KEY(product_id).
La huella cambia cuando se cambia el contenido de una entrada sintética.
12 pruebas de la política pura aprobadas: consultar supabase-image-cache-policy.mjs.
No se han probado DDL, trigger, HTTP real, concurrencia DB o navegador.
