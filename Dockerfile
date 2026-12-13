FROM node:24-bookworm-slim AS frontend
WORKDIR /build
ARG VITE_TRIAL_CONTACT_WECHAT=
ENV VITE_TRIAL_CONTACT_WECHAT=$VITE_TRIAL_CONTACT_WECHAT
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim-bookworm AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 DATA_DIR=/data LIBRARY_DIRS=/library RUN_WORKER=0
RUN apt-get update && apt-get install -y --no-install-recommends ocrmypdf tesseract-ocr-chi-sim tesseract-ocr-eng fonts-noto-cjk && rm -rf /var/lib/apt/lists/*
WORKDIR /app/backend
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/app ./app
COPY --from=frontend /build/dist /app/frontend/dist
RUN useradd --uid 10001 --create-home reader && mkdir /data && chown reader:reader /data
USER 10001:10001
EXPOSE 8765
HEALTHCHECK --interval=30s --timeout=5s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8765/api/health')"
CMD ["uvicorn","app.main:app","--host","0.0.0.0","--port","8765"]
