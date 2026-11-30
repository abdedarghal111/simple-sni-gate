# Simple SNI Gate

<p align="center">
    <img src="./.github/images/logo.png" alt="App icon" width="200">
</p>

<p align="center">
    <a href="#sobre-el-repositorio">Sobre el repositorio</a> ·
    <a href="#funcionalidades">Funcionalidades</a> ·
    <a href="#uso">Uso</a> ·
    <a href="#rendimiento">Rendimiento</a> ·
    <a href="#licencia">Licencia</a>
</p>

## Sobre el repositorio

Si tienes un solo servidor y quieres alojar en él varias webs con poco tráfico, todas necesitan los mismos puertos 80 y 443. Simple SNI Gate se pone delante, con su propio contenedor y su configuración, y manda cada conexión a la web de su dominio. Así cada web recibe su tráfico como si estuviera en un servidor aparte y se ocupa de lo suyo, incluidos su HTTPS y sus certificados.

## Funcionalidades

- **Reparto por dominio:** lee el dominio de cada conexión (el SNI en HTTPS o el `Host` en HTTP) sin descifrar nada.
- **Invisible:** pasa los datos tal cual, y con la cabecera PROXY v2 la web recibe la IP real del visitante.
- **Protección contra abusos:** límites de conexiones por IP y bloqueo temporal de las IP que abusan.
- **Tiempos de espera:** corta las conexiones que no dicen su dominio, las que no responden y las que se quedan paradas.
- **Registro claro:** escribe en la terminal cada error, cada falta y cada bloqueo.
- **Sin dependencias:** Node 24 ejecutando TypeScript directamente.

## Uso

Toda la configuración va en el `docker-compose.yml`, junto a las webs:

```yaml
services:
  gate:
    build: https://github.com/abdedarghal111/simple-sni-gate.git
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
    environment:
      ROUTES: "ejemplo.com=web1,otro.com=web2"  # dominio=destino (incluye su www.)
      PROXY_PROTOCOL: "true"                    # envía la IP del visitante (la web tiene que leerla)
      MAX_CONNECTIONS_PER_IP: "300"             # conexiones abiertas a la vez por IP
      RATE_PER_IP: "1000"                       # conexiones nuevas por IP cada 10 s
      STRIKES_TO_BAN: "50"                      # faltas en 10 min que bloquean una IP
      BAN_SECONDS: "900"                        # lo que dura un bloqueo
      ALLOWED_IPS: ""                           # IP sin límites ni bloqueos

  web1:
    image: web1

  web2:
    image: web2
```

Cada conexión va al mismo puerto del destino. Tienes el ejemplo completo, con las opciones de seguridad del contenedor, en [docker-compose.example.yml](./docker-compose.example.yml).

Para desarrollar: `pnpm install`, `pnpm test` y `pnpm run check`.

## Rendimiento

Medido con `ab` en un portátil (Intel i5-1334U), con una web de Node que responde "ok", todo en la misma máquina:

| Medida | Web directa | Con Simple SNI Gate |
| --- | --- | --- |
| Tiempo por petición, de una en una | 0,11 ms | 0,16 ms |
| Conexiones nuevas por segundo (50 a la vez) | 40.000 | 16.000 |
| Peticiones por segundo con keep-alive (50 a la vez) | 44.000 | 17.700 |
| Descarga de 1 GB | 10,9 GB/s | 2,7 GB/s |
| Memoria | | 84 MB en reposo y unos 37 KB por conexión abierta |

Usa un solo núcleo. Con el máximo de 10.000 conexiones abiertas, la memoria no pasa de unos 450 MB.

## Licencia

MIT, ver [LICENSE](./LICENSE).
