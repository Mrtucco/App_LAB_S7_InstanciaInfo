// API REST - App de laboratorio S7 (EFS + ALB)
// Introduccion al Cloud Computing (CDY2201)
// Muestra los datos de la instancia EC2 (ID, IP publica, IP privada) donde se ejecuta,
// y permite generar un registro que se guarda en el EFS compartido (/mnt/efs).

const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const http = require('http');

const app = express();
const PORT = process.env.PORT || 3000;

// Ruta del EFS montado en la instancia EC2 (configurable por variable EFS_PATH).
const EFS_PATH = process.env.EFS_PATH || '/mnt/efs';
// Prefijo de los archivos de reporte que se generan en el EFS (uno por cada clic).
const REPORT_PREFIX = 'reporte_';

app.use(cors());
app.use(express.json());

// --- Utilidad: leer el metadata de la instancia EC2 (IMDS) ---
// En una instancia EC2 real, estos datos se obtienen del servicio de metadatos (IMDS)
// en 169.254.169.254. Las instancias modernas usan IMDSv2, que requiere pedir primero
// un token (PUT) y luego enviarlo en cada consulta (header X-aws-ec2-metadata-token).
// Si no se puede (ej: entorno local fuera de AWS), se usan valores simulados por variables de entorno.

const IMDS_HOST = '169.254.169.254';
const IMDS_TIMEOUT = Number(process.env.IMDS_TIMEOUT || 2000);

// Pide un token de IMDSv2 (válido unos segundos). Si falla, devuelve null (se intentará IMDSv1).
function getImdsToken() {
  return new Promise((resolve) => {
    const req = http.request(
      {
        host: IMDS_HOST,
        path: '/latest/api/token',
        method: 'PUT',
        timeout: IMDS_TIMEOUT,
        headers: { 'X-aws-ec2-metadata-token-ttl-seconds': '21600' },
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => resolve(res.statusCode === 200 ? data.trim() : null));
      }
    );
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.end();
  });
}

// Lee un valor del metadata. Usa el token IMDSv2 si está disponible; si no, intenta IMDSv1.
function getMetaValue(pathMeta, token) {
  return new Promise((resolve) => {
    const headers = token ? { 'X-aws-ec2-metadata-token': token } : {};
    const req = http.request(
      { host: IMDS_HOST, path: '/latest/meta-data/' + pathMeta, timeout: IMDS_TIMEOUT, headers },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => resolve(res.statusCode === 200 ? data : null));
      }
    );
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.end();
  });
}

async function getInstanceInfo() {
  // Primero obtiene el token de IMDSv2 (si la instancia lo exige). Luego consulta el metadata.
  const token = await getImdsToken();
  const instanceId = (await getMetaValue('instance-id', token)) || process.env.SIM_INSTANCE_ID || 'i-desconocida (local)';
  const privateIp = (await getMetaValue('local-ipv4', token)) || process.env.SIM_PRIVATE_IP || '127.0.0.1 (local)';
  const publicIp = (await getMetaValue('public-ipv4', token)) || process.env.SIM_PUBLIC_IP || 'sin-ip-publica (local)';
  const az = (await getMetaValue('placement/availability-zone', token)) || process.env.SIM_AZ || 'az-local';
  const os = require('os');
  // Sistema operativo: en EC2 (Amazon Linux) os.type() = 'Linux'. Mostramos tipo + plataforma.
  const so = `${os.type()} (${os.platform()})`;
  // Nombre de la instancia derivado de la letra final de la AZ: us-east-1a -> EC2-WEB-A, 1b -> EC2-WEB-B, etc.
  const letraAz = (String(az).match(/[a-z]$/i) || ['?'])[0].toUpperCase();
  const nombreInstancia = `EC2-WEB-${letraAz}`;
  return { instanceId, privateIp, publicIp, az, hostname: os.hostname(), so, nombreInstancia };
}

// --- Endpoints ---

// Salud (para el health check del ALB)
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Devuelve los datos de la instancia EC2 donde corre este backend
app.get('/api/instancia', async (req, res) => {
  try {
    const info = await getInstanceInfo();
    res.json(info);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Genera un ARCHIVO DE REPORTE NUEVO por cada clic, con los datos de la instancia EC2
// (los mismos que muestra la página) y la fecha/hora de generación. El nombre incluye
// el ID de la instancia y una marca de tiempo, de modo que cada instancia y cada clic
// crean un archivo distinto en el EFS compartido.
app.post('/api/registro', async (req, res) => {
  try {
    if (!fs.existsSync(EFS_PATH)) {
      return res.status(500).json({ error: `La ruta EFS ${EFS_PATH} no existe. Verifica que el EFS esté montado.` });
    }
    const info = await getInstanceInfo();
    const ahora = new Date();
    const fechaLegible = ahora.toISOString().replace('T', ' ').substring(0, 19); // YYYY-MM-DD HH:MM:SS
    // Marca de tiempo apta para nombre de archivo (sin ':' ni '.')
    const sello = ahora.toISOString().replace(/[:.]/g, '-');
    const nombreArchivo = `${REPORT_PREFIX}${info.instanceId}_${sello}.txt`;
    const rutaArchivo = path.join(EFS_PATH, nombreArchivo);

    const contenido =
      `=== Reporte de instancia EC2 ===\n` +
      `Fecha de generación    : ${fechaLegible} (UTC)\n` +
      `ID de instancia        : ${info.instanceId}\n` +
      `IP pública             : ${info.publicIp}\n` +
      `IP privada             : ${info.privateIp}\n` +
      `Zona de disponibilidad : ${info.az}\n` +
      `Hostname               : ${info.hostname}\n`;

    fs.writeFileSync(rutaArchivo, contenido, 'utf8');
    res.json({
      mensaje: 'Reporte generado en el EFS compartido',
      archivo: nombreArchivo,
      ruta: rutaArchivo,
      instancia: info,
      fecha: fechaLegible,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Lista los ARCHIVOS DE REPORTE que existen en el EFS (visibles desde cualquier instancia,
// porque el EFS es compartido). Devuelve nombre y fecha de modificación de cada archivo.
app.get('/api/registros', (req, res) => {
  try {
    if (!fs.existsSync(EFS_PATH)) {
      return res.json({ ruta: EFS_PATH, total: 0, archivos: [] });
    }
    const archivos = fs.readdirSync(EFS_PATH)
      .filter((f) => f.startsWith(REPORT_PREFIX) && f.endsWith('.txt'))
      .map((f) => {
        const stat = fs.statSync(path.join(EFS_PATH, f));
        return { nombre: f, modificado: stat.mtime.toISOString().replace('T', ' ').substring(0, 19) };
      })
      .sort((a, b) => (a.modificado < b.modificado ? 1 : -1)); // más recientes primero
    res.json({ ruta: EFS_PATH, total: archivos.length, archivos });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, () => console.log(`API S7 (instancia-info + EFS) escuchando en el puerto ${PORT}`));
