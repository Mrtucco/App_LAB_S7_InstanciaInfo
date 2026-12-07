# App de Laboratorio S7 — Instancia EC2, EFS y ALB
## Introducción al Cloud Computing (CDY2201)

Aplicación de ejemplo para el **laboratorio práctico de la Semana 7**. Sirve para comprobar, de forma visual, dos conceptos de escalabilidad y alta disponibilidad en la nube:

1. **Identidad de la instancia:** el frontend muestra el **ID de la instancia EC2**, su **IP pública** y su **IP privada** (y su zona de disponibilidad). Así, al entrar por el **DNS del balanceador (ALB)** y refrescar, verás cómo te atiende una u otra instancia.
2. **Almacenamiento compartido (EFS):** un botón **"Generar registro en EFS"** crea un **archivo de reporte** dentro del **EFS montado** (`/mnt/efs`) con los datos de la instancia (ID, IP pública/privada, AZ) y la fecha/hora. Cada clic y cada instancia generan un archivo distinto (`reporte_<id>_<fecha>.txt`). Como el EFS es compartido, esos archivos son visibles desde **todas** las instancias.

> **Nota:** el **Auto Scaling** (escalado automático de instancias) es contenido **teórico** de la Semana 7 (guía y quiz); en este laboratorio **no** se implementa. Las dos instancias del laboratorio se lanzan manualmente y se registran directamente en el ALB.

Arquitectura: **frontend nginx** + **backend Node.js (Express)**, dockerizados. El backend lee el **metadata de EC2** (ID e IP) y escribe/lee en el EFS.

---

## Estructura de la carpeta

```
App_LAB_S7_InstanciaInfo/
├── backend/
│   ├── server.js            → API: /api/health, /api/instancia, /api/registro, /api/registros
│   ├── package.json
│   └── Dockerfile
├── frontend/
│   ├── index.html           → muestra datos de la instancia + botones
│   ├── app.js
│   ├── styles.css
│   ├── nginx.conf           → sirve la web y hace proxy de /api al backend
│   └── Dockerfile
├── docker-compose.yml               → despliegue en AWS (monta /mnt/efs del host)
├── docker-compose.local-test.yml    → SOLO prueba local (simula EFS y metadata)
├── .env.example
└── README.md
```

---

## Endpoints de la API

| Método | Ruta | Acción |
|---|---|---|
| GET | `/api/health` | Estado del backend (lo usa el health check del ALB) |
| GET | `/api/instancia` | Devuelve ID, IP pública, IP privada y AZ de la instancia EC2 |
| POST | `/api/registro` | Crea un **archivo de reporte** `reporte_<id-instancia>_<fecha>.txt` en `/mnt/efs` con los datos de la instancia y la fecha/hora |
| GET | `/api/registros` | Lista los **archivos de reporte** (`reporte_*.txt`) guardados en el EFS, con su fecha |

> El backend obtiene los datos de la instancia desde el **servicio de metadatos de EC2** (`169.254.169.254`). Si no está disponible (por ejemplo, al probar en tu computador), usa valores simulados definidos por variables de entorno, para poder ver la app funcionando fuera de AWS.

---

## A) Prueba local (opcional, en tu computador con Docker Desktop)

Sirve para ver la app funcionando **sin AWS**. Simula el EFS con una carpeta local y datos de instancia ficticios.

```bash
cd App_LAB_S7_InstanciaInfo
docker compose -f docker-compose.local-test.yml up -d --build
```

Abre en el navegador: `http://localhost:8080`. Prueba los botones (generar registro y listar). Los registros se guardan en la carpeta `./efs-local` (que simula el EFS).

Para detener y limpiar:
```bash
docker compose -f docker-compose.local-test.yml down
```

> Esta prueba fue validada: los cuatro endpoints responden y el registro se escribe/lee correctamente en la carpeta que simula el EFS.

---

## B) Despliegue en AWS — Laboratorio de la Semana 7 (paso a paso)

> Requisitos previos del laboratorio: una VPC con al menos dos subredes públicas en zonas de disponibilidad distintas (puede ser la VPC existente del laboratorio), y permisos para crear EC2, EFS y ALB.

### Paso 1 — Lanzar las dos instancias EC2
1. Lanza **dos instancias EC2** (Amazon Linux 2023), cada una en una subred pública distinta (2 AZ), con un Security Group que permita **80 (HTTP)** y **22 (SSH)**. Tener dos instancias es lo que permite ver el balanceo del ALB.
   > El 80 (HTTP) ábrelo desde `0.0.0.0/0` para poder entrar por la **IP pública directa** de cada instancia (Paso 6). Más adelante (Paso 5) agregarás además el 80 con origen `SG-ALB` para el acceso por el balanceador. Ver el cuadro **"Dos formas de entrar a la app"** más abajo.
2. **Anota el Security Group** asignado a las instancias (por ejemplo, `SG-EC2-WEB`): lo usarás en el Paso 2 como **origen** del acceso NFS al EFS.
3. **Sube el hop limit de IMDSv2 a 2** en cada instancia, para que la app (dentro de Docker) pueda leer el metadata y mostrar el ID/IP/AZ reales:
```bash
TOKEN=$(curl -s -X PUT "http://169.254.169.254/latest/api/token" -H "X-aws-ec2-metadata-token-ttl-seconds: 21600")
INSTANCE_ID=$(curl -s -H "X-aws-ec2-metadata-token: $TOKEN" http://169.254.169.254/latest/meta-data/instance-id)
aws ec2 modify-instance-metadata-options --instance-id "$INSTANCE_ID" --http-put-response-hop-limit 2 --http-endpoint enabled
```
> También se puede hacer desde la consola: **EC2 → Actions → Instance settings → Modify instance metadata options → PUT response hop limit = 2**. Si no lo haces, la web mostrará valores de ejemplo (`i-local-0001`, `198.51.100.10`) en vez de los datos reales de la instancia.
4. Verifica en la consola de **EC2 → Instances** que **ambas instancias quedan en estado "Running"** (nombre y AZ visibles).

> **¿Necesitas repasar cómo crear una instancia EC2?** El paso a paso (AMI, tipo de instancia, par de claves `.pem`/vockey, Security Group y lanzamiento) está en la **guía de la Semana 5** (y antes en la Semana 2). Aquí se da por conocido; el foco es montar el EFS y poner el ALB por delante.

> **¿Por qué primero las EC2?** Al crear el EFS necesitas indicar el Security Group de las instancias como origen autorizado del puerto 2049 (NFS). Por eso conviene tenerlas creadas antes.

### Paso 2 — Crear el sistema de archivos EFS
1. **Crea primero un Security Group para el EFS** en **EC2 → Security Groups** (por ejemplo `SG-EFS`), en la misma VPC, con una regla de entrada **NFS / puerto 2049** cuyo **origen** sea el Security Group de las instancias EC2 del Paso 1 (`SG-EC2-WEB`).
2. Entra a **EFS** → **Create file system** y selecciona la **VPC** del laboratorio.
3. En los mount targets (subredes/AZ de tus instancias), **asigna el Security Group `SG-EFS`** que creaste (reemplaza el SG por defecto).
4. Anota el **ID del EFS** (formato `fs-xxxxxxxx`).

### Paso 3 — Montar el EFS en cada instancia
1. En **cada instancia**, conéctate e instala Docker, el plugin de Docker Compose v2 y las utilidades de EFS, y monta el EFS:
```bash
sudo yum update -y
sudo yum install docker -y
sudo systemctl start docker
sudo systemctl enable docker
sudo usermod -aG docker ec2-user
# Instalar Docker Compose v2 como plugin (incluye buildx; evita el error "compose build requires buildx")
sudo mkdir -p /usr/local/lib/docker/cli-plugins
sudo curl -SL https://github.com/docker/compose/releases/download/v2.24.7/docker-compose-linux-x86_64 -o /usr/local/lib/docker/cli-plugins/docker-compose
sudo chmod +x /usr/local/lib/docker/cli-plugins/docker-compose
docker compose version
# Utilidades de EFS y montaje
sudo yum install -y amazon-efs-utils
sudo mkdir -p /mnt/efs
sudo mount -t efs -o tls <ID-DEL-EFS>:/ /mnt/efs
```
2. **Persiste el montaje en `/etc/fstab`** para que el EFS se remonte automáticamente al reiniciar la instancia (si no, el montaje se pierde tras un reinicio):
```bash
echo "<ID-DEL-EFS>:/ /mnt/efs efs _netdev,tls 0 0" | sudo tee -a /etc/fstab
sudo mount -a
```
> `_netdev` espera a que haya red antes de montar el EFS; `tls` cifra la conexión; `sudo mount -a` relee `/etc/fstab` para verificar que la línea quedó correcta. Reemplaza `<ID-DEL-EFS>` por el ID real de tu EFS.

### Paso 4 — Desplegar la app en cada instancia
1. Copia la carpeta `App_LAB_S7_InstanciaInfo` a **cada instancia** (por `scp` o software como WinSCP/FileZilla; recuerda la clave `.pem`/vockey desde "AWS Details").
2. En **cada instancia**, entra en la carpeta y levanta la app:
```bash
cd App_LAB_S7_InstanciaInfo
sudo docker compose up -d --build
sudo docker compose ps
```
> Con el plugin de Docker Compose v2 instalado (Paso 3), `docker compose` ya trae `buildx` y construye sin problemas. **No necesitas** `DOCKER_BUILDKIT=0`.
3. Abre `http://<IP-PÚBLICA-EC2>` de cada instancia y verifica que se muestran el **ID, la IP pública y la IP privada** de esa instancia. Prueba el botón **"Generar registro en EFS"**.

### Paso 5 — Crear el Application Load Balancer (ALB)
1. **Crea un Security Group para el ALB** (`SG-ALB`) en la misma VPC con:
   - **Entrada:** HTTP 80 desde `0.0.0.0/0`.
   - **Salida:** HTTP 80 hacia `SG-EC2-WEB`. **Crítico:** sin regla de salida, el health check no llega y las instancias quedan "unhealthy". (Un SG nuevo trae salida "todo el tráfico" por defecto; si te la quitaron, agrégala.)
2. En `SG-EC2-WEB` (de las instancias), agrega **entrada HTTP 80 con origen `SG-ALB`** (el SG del balanceador, no una IP ni el propio SG).
3. Ve a **EC2 → Load Balancers → Create → Application Load Balancer**. Colócalo en las **2 subredes públicas** (2 AZ) y asígnale `SG-ALB`.
4. Crea un **Target Group** que apunte al **puerto 80** de las instancias, con **health check** en `/api/health` (código 200).
5. **Registra las dos instancias** del Paso 1 en el Target Group y espera a que queden "healthy".

> **Cadena de SGs:** `SG-ALB` (in: HTTP 80 ← 0.0.0.0/0 · out: HTTP 80 → SG-EC2-WEB) → `SG-EC2-WEB` (in: HTTP 80 ← SG-ALB) → `SG-EFS` (in: NFS 2049 ← SG-EC2-WEB).
>
> **Si queda "unhealthy":** 1) ¿el SG del ALB tiene regla de **salida** HTTP 80 hacia SG-EC2-WEB? (lo más común) 2) ¿SG-EC2-WEB tiene entrada HTTP 80 desde SG-ALB? 3) ¿health check en `/api/health` puerto 80? 4) ¿`curl -i http://localhost/api/health` da 200 en la instancia?

> ### ⚠️ Dos formas de entrar a la app: por el ALB o por la IP pública directa
> La app se puede abrir por **dos vías distintas**, y **cada una necesita una regla de entrada diferente en `SG-EC2-WEB`**. Esta es la causa más común de "los contenedores están Up pero el navegador no muestra nada":
>
> | Cómo entras | URL | Regla necesaria en `SG-EC2-WEB` (puerto 80) |
> |---|---|---|
> | **Por el ALB** (lo normal) | DNS del balanceador | Entrada HTTP 80 con **origen = `SG-ALB`** |
> | **Por la IP pública directa** de la EC2 | `http://<IP-PUBLICA-EC2>` | Entrada HTTP 80 con **origen = `0.0.0.0/0`** (Anywhere) |
>
> - Si `SG-EC2-WEB` **solo** tiene el 80 abierto desde `SG-ALB`, funcionará por el **DNS del ALB** pero **no** por la IP pública directa (el navegador se queda sin respuesta), aunque los contenedores estén corriendo.
> - En este laboratorio **sí** queremos entrar por la IP pública directa (Paso 6, para ver los datos de cada instancia por separado), así que **agrega también la regla 80 desde `0.0.0.0/0`**.
> - Detalle de red: `172.31.x.x` es la **IP privada**; usa la **IP pública** (p. ej. la que muestra la propia app), con **`http://`** (no `https`). La IP pública cambia si paras/arrancas la instancia (salvo que uses una IP elástica).
> - **Nota de buenas prácticas:** en producción lo recomendado es lo contrario — dejar el 80 de la EC2 **solo** desde `SG-ALB` y no exponer la instancia a `0.0.0.0/0`, para que todo el tráfico pase por el balanceador. Aquí se abre a Anywhere únicamente con fines didácticos.

### Paso 6 — Validar el conjunto (evidencias)
1. **Acceso por el ALB:** entra por el **DNS del Load Balancer** y **refresca** varias veces: los datos de instancia (ID/IP) deben ir cambiando entre las dos instancias.
2. **Reportes en EFS:** pulsa **"Generar registro en EFS"** entrando por el ALB y también entrando directo por la IP pública de cada instancia. Cada clic crea un **archivo de reporte** con los datos de la instancia que lo generó y la fecha/hora.
3. **EFS compartido:** entra por SSH a **cada** instancia (por su IP pública) y lista los archivos de reporte del EFS para comprobar que los creados desde cualquier instancia se ven en ambas:
```bash
ls -l /mnt/efs/reporte_*.txt
cat /mnt/efs/reporte_*.txt
```
   O usa el botón **"Listar registros del EFS"** en la web (entrando por distintas IP): debe mostrar los mismos archivos de reporte.

---

## Limpieza de recursos (importante)

Al terminar, elimina para no consumir créditos:
- El **Application Load Balancer** y su Target Group.
- Las **dos instancias EC2**.
- El **EFS**.

---

## Notas

- El despliegue usa **Docker Compose v2** instalado como plugin (`docker compose`, con espacio), que incluye `buildx`. Con el plugin instalado **no** se requiere `DOCKER_BUILDKIT=0`. Si en algún entorno antiguo solo estuviera el binario `docker-compose` (v1, con guion), instala primero el plugin v2 como se indica en el Paso 3.
- Esta app **no usa base de datos**: su objetivo es evidenciar la instancia, el EFS compartido y el balanceo. La base de datos (RDS) ya se practicó en la Semana 5 y se integra en la Semana 8.

---

**Introducción al Cloud Computing (CDY2201)**
Creado por Ignacio Pastenet · DuocUC · Campus Virtual
