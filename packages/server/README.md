# Server (Node.js + Express)

Todavía no está creado. Este paquete contendrá la REST API: validación de
entradas, persistencia de sesiones y orquestación de llamadas al servicio de
reconstrucción de Python.

Consulta el [README.md](../../README.md) raíz para conocer la arquitectura y las
convenciones de todo el repositorio.

## Relación con el contrato 3D

El servidor valida y reenvía el bloque `pattern3d`; no calcula geometría ni
realiza reconstrucciones. La validación utiliza el validador compartido de
`packages/schema`, por lo que el servidor y el cliente rechazan los mismos
payloads malformados por las mismas razones.
