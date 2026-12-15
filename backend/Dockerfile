FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \ 
    PYTHONUNBUFFERED=1 \ 
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app 

RUN apt-get update && apt-get install -y --no-install-recommends \
    binutils \
    fonts-liberation \
    gdal-bin \
    libgdal-dev \
    libgeos-c1v5 \
    libproj-dev \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt /app/
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install --no-cache-dir -r requirements.txt

RUN useradd -m -u 1000 appuser && chown -R appuser:appuser /app
USER appuser

COPY --chown=appuser:appuser . .
RUN chmod +x /app/entrypoint.sh

EXPOSE 8000
ENTRYPOINT [ "/app/entrypoint.sh" ]