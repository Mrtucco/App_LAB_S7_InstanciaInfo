FROM nginx:alpine
# Plantilla de nginx: el entrypoint oficial la procesa con envsubst al arrancar,
# reemplazando ${BACKEND_UPSTREAM}. Por defecto apunta al servicio "backend" (red bridge, local).
# En AWS (host network) se pasa BACKEND_UPSTREAM=127.0.0.1:3000 desde docker-compose.
ENV BACKEND_UPSTREAM=backend:3000
COPY nginx.conf.template /etc/nginx/templates/default.conf.template
COPY index.html styles.css app.js /usr/share/nginx/html/
EXPOSE 80
