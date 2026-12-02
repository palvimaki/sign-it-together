FROM python:3.12-slim

WORKDIR /srv/app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app
COPY static ./static
COPY serve.py .

ENV SIT_HOST=0.0.0.0
ENV SIT_PORT=8460
ENV SIT_DATA_DIR=/data

VOLUME ["/data"]
EXPOSE 8460

USER nobody
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8460", "--proxy-headers"]
