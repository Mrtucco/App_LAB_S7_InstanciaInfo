// Frontend - App de laboratorio S7 (instancia EC2 + EFS + ALB)

const instanceId = document.getElementById('instanceId');
const publicIp = document.getElementById('publicIp');
const privateIp = document.getElementById('privateIp');
const az = document.getElementById('az');
const hostname = document.getElementById('hostname');
const so = document.getElementById('so');
const nombreInstancia = document.getElementById('nombreInstancia');
const btnRefrescar = document.getElementById('btn-refrescar');
const btnRegistro = document.getElementById('btn-registro');
const mensajeRegistro = document.getElementById('mensaje-registro');
const btnListar = document.getElementById('btn-listar');
const listaRegistros = document.getElementById('lista-registros');
const rutaEfs = document.getElementById('ruta-efs');

async function cargarInstancia() {
  instanceId.textContent = 'cargando...';
  try {
    const res = await fetch('/api/instancia');
    const info = await res.json();
    instanceId.textContent = info.instanceId;
    publicIp.textContent = info.publicIp;
    privateIp.textContent = info.privateIp;
    az.textContent = info.az;
    hostname.textContent = info.hostname;
    so.textContent = info.so;
    nombreInstancia.textContent = info.nombreInstancia;
  } catch {
    instanceId.textContent = 'error al obtener datos';
  }
}

btnRefrescar.addEventListener('click', cargarInstancia);

btnRegistro.addEventListener('click', async () => {
  mensajeRegistro.textContent = 'Generando reporte...';
  mensajeRegistro.className = 'mensaje';
  try {
    const res = await fetch('/api/registro', { method: 'POST' });
    const data = await res.json();
    if (res.ok) {
      mensajeRegistro.textContent = 'Reporte creado en el EFS: ' + data.archivo + ' (generado el ' + data.fecha + ' UTC)';
      mensajeRegistro.className = 'mensaje ok';
    } else {
      mensajeRegistro.textContent = data.error || 'Error al generar el reporte';
      mensajeRegistro.className = 'mensaje error';
    }
  } catch {
    mensajeRegistro.textContent = 'Error al generar el reporte en el EFS';
    mensajeRegistro.className = 'mensaje error';
  }
});

btnListar.addEventListener('click', async () => {
  listaRegistros.textContent = 'Listando...';
  try {
    const res = await fetch('/api/registros');
    const data = await res.json();
    rutaEfs.textContent = 'Carpeta: ' + (data.ruta || '') + ' · Total de archivos de reporte: ' + (data.total || 0);
    if (data.archivos && data.archivos.length > 0) {
      listaRegistros.textContent = data.archivos
        .map((a) => a.nombre + '   (modificado: ' + a.modificado + ' UTC)')
        .join('\n');
    } else {
      listaRegistros.textContent = 'Aún no hay archivos de reporte en el EFS. Genera uno con el botón de arriba.';
    }
  } catch {
    listaRegistros.textContent = 'Error al listar los archivos de reporte del EFS.';
  }
});

// Cargar datos de la instancia al abrir la página
cargarInstancia();
