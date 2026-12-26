FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt LICENSE ./
RUN pip install --no-cache-dir -r requirements.txt
COPY server server
COPY web web
COPY game game
COPY tools tools
ENV WEB_HOST=0.0.0.0 WEB_PORT=8090
EXPOSE 8090
CMD ["python", "-u", "server/app.py"]
