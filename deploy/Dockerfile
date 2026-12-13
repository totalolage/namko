FROM oven/bun:1.4.2-debian
WORKDIR /app
COPY namko.js /app/namko.js
USER bun
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD ["bun", "-e", "const r = await fetch('http://127.0.0.1:8080/api/health'); if (!r.ok || (await r.json()).status !== 'ok') process.exit(1)"]
CMD ["bun", "/app/namko.js"]
