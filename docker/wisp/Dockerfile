FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY requirements.txt /tmp/wisp-requirements.txt
RUN pip install --no-cache-dir --only-binary=:all: -r /tmp/wisp-requirements.txt
USER 65532:65532
EXPOSE 6001
CMD ["python", "-m", "wisp.server", "--host", "0.0.0.0", "--port", "6001", "--threads", "1", "--block-udp", "--dns-order", "ipv4first"]
