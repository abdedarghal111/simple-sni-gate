# Simple SNI Gate

Puente TCP para servir varias webs desde los mismos puertos 80 y 443: lee el dominio de cada conexión (el SNI de TLS o la cabecera `Host` de HTTP) y la pasa tal cual, sin descifrarla, a la máquina de ese dominio. Va en Docker y se configura con variables de entorno.

- Node 24 + TypeScript.
- Organización de `src/`:
  - `main.mts`: el punto de entrada.
  - `Config.mts`: la configuración, leída de las variables de entorno.
  - `Bridge.mts`: el puente (servidores, límites, tiempos de espera, unión con el destino y apagado).
  - `Guard.mts`: la protección contra abusos por IP.
  - `HostnameReader.mts`, `ProxyProtocol.mts` e `IpAddress.mts`: la lectura del dominio, la cabecera PROXY v2 y las IP.
- `test/`: las pruebas con `node:test`, una por clase (`Clase.test.mts`).
- Abrir: `npm start`. Comprobar: `npm test`.
- Prioridad absoluta a la sencillez.
- Las decisiones son mías, pregúntamelas.
- Los archivos se modifican solo con las herramientas de edición (Edit y Write), para que yo vea cada cambio.

## Reglas del código

- Código sencillo y mantenible: lo mínimo que resuelva el problema.
- Programación orientada a objetos: una clase por archivo, con el nombre de la clase. Lo que no se usa fuera de la clase es `private`.
- Los errores y los abusos se escriben en la terminal con `console.error` o `console.warn`, en una línea que diga qué ha pasado.
- Todo `if`, `else`, `for` y `while` lleva llaves.
- Indentación de 4 espacios.
- Las importaciones son relativas y con la extensión `.mts`.
- Comentarios en español, formales, cortos, sobre lo que hace el código, y con TSDoc en funciones y tipos.
  - Solo describen el código que acompañan. Nunca llevan justificaciones, consecuencias, avisos, el entorno ni instrucciones: eso va en el chat.
- Cada archivo empieza con un comentario formal que describe su función.

## Commits

- Cada commit es atómico, en inglés, sigue Conventional Commits (con ámbito cuando el cambio es específico) y es una sola línea, lo más corta posible. El mensaje es únicamente esa línea.
- Cuando te pida commits:
  1. Prepara una hoja de ruta con cada commit: su mensaje y un resumen breve de lo que hace y de los archivos que toca.
  2. Pasa a staging el primer commit y pregúntame si quiero cambios o lo confirmo.
  3. Cuando te diga que lo confirme, haz ese commit, pasa a staging el siguiente y vuelve a preguntarme.
  4. Repite hasta terminar la hoja de ruta.
- El staging se prepara siempre con comandos de git y sin tocar los archivos de trabajo: los archivos enteros con `git add`, y las líneas sueltas con un parche aplicado al índice (`git apply --cached`).
