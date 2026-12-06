# Remote Jitsi

> Respaldo técnico del proyecto, generado el 2026-12-06.

Stack Jitsi Meet para despliegues remotos con planificador de reuniones, bot de música, backend de pizarra Excalidraw y grabación mediante Jibri.

![Stack](https://img.shields.io/badge/stack-node:20-bookworm-slim-blue)

## Contenido

- [Arquitectura](#arquitectura)
- [Estructura del proyecto](#estructura-del-proyecto)
- [Requisitos](#requisitos)
- [Despliegue](#despliegue)
- [Variables de entorno](#variables-de-entorno)
- [Operación](#operación)
- [Seguridad y datos excluidos](#seguridad-y-datos-excluidos)

## Arquitectura

| Servicio | Imagen / Build | Puertos | Depende de |
|---|---|---|---|
| `teams-jitsi-web` | `jitsi/web:stable-10888` | 8083:80, 8444:443 | teams-prosody, scheduler |
| `scheduler` | `build: ./scheduler` | — | scheduler-db |
| `scheduler-db` | `postgres:15-alpine` | — | — |
| `musicbot` | `build: ./musicbot` | — | scheduler |
| `whiteboard` | `jitsi/excalidraw-backend:2026.3.0` | — | teams-jitsi-web |
| `jibri` | `jitsi/jibri:stable-10888` | — | teams-jicofo |
| `teams-prosody` | `jitsi/prosody:stable-10888` | 5223:5222 | — |
| `teams-jicofo` | `jitsi/jicofo:stable-10888` | — | teams-prosody, musicbot |
| `teams-jvb` | `jitsi/jvb:stable-10888` | 10000:10000/udp, 4443:4443 | teams-prosody |

**Características principales**

- Jitsi Meet stable-10888
- Scheduler de reuniones con PostgreSQL 15
- Music bot
- Whiteboard Excalidraw
- Grabación con Jibri

## Estructura del proyecto

```text
├── jitsi/  (1 archivos)
├── musicbot/  (3 archivos)
├── scheduler/  (1 archivos)
├── README.md
├── docker-compose.yml
```

## Requisitos

- Docker Engine 24 o superior
- Docker Compose v2 (`docker compose`)
- Acceso a las imágenes y registros utilizados por los servicios

## Despliegue

```bash
# 1. Preparar variables de entorno
# revisar y crear .env si el compose lo requiere

# 2. Levantar el stack
docker compose up -d

# 3. Verificar estado y logs
docker compose ps
docker compose logs -f --tail=100
```

## Variables de entorno

El proyecto no incluye un archivo `.env.example`. Revisar el compose para detectar variables requeridas.

## Operación

```bash
docker compose restart <servicio>   # reiniciar un servicio
docker compose pull && docker compose up -d   # actualizar imágenes
docker compose down                # detener el stack (conserva volúmenes)
```

## Seguridad y datos excluidos

Este repositorio fue preparado como respaldo de código y configuración. Se excluyeron deliberadamente:

- Bases de datos, dumps SQL, archivos SQLite y volúmenes de datos (`volumes/`, `db_data/`, `pgdata/`, etc.).
- Archivos `.env` reales, certificados, claves privadas y material criptográfico.
- Credenciales y secretos embebidos en archivos de configuración; los valores fueron reemplazados por `CHANGE_ME`.
- Directorios de runtime (`data/`, `uploads/`, `logs/`, `storage/`, `node_modules/`, artefactos de build).

Antes de desplegar, completar las variables en `.env` con las credenciales del entorno y rotar cualquier secreto que haya estado expuesto.

## Origen

- **Host:** `10.250.10.21`
- **Ruta original:** `/home/djeldres/ia/remote-jitsi`
- **Fecha de respaldo:** 2026-12-06

---
_Respaldo técnico de proyecto interno. Todos los derechos reservados._
