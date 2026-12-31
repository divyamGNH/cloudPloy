#!/bin/bash
set -euo pipefail

dnf install -y docker
systemctl enable --now docker

token=$(curl -fsS --retry 5 -X PUT -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' \
  http://169.254.169.254/latest/api/token)
private_ip=$(curl -fsS -H "X-aws-ec2-metadata-token: $token" \
  http://169.254.169.254/latest/meta-data/local-ipv4)

kafka_image=apache/kafka:4.4.0
docker volume create cloudploy-kafka-data
docker run --rm --user 0 --entrypoint chown -v cloudploy-kafka-data:/data "$kafka_image" appuser:root /data
docker run -d --name cloudploy-kafka --restart unless-stopped \
  -p "$private_ip:9092:9092" -v cloudploy-kafka-data:/data \
  -e KAFKA_LOG_DIRS=/data -e KAFKA_NODE_ID=1 \
  -e KAFKA_PROCESS_ROLES=broker,controller \
  -e KAFKA_CONTROLLER_QUORUM_VOTERS=1@localhost:9093 \
  -e KAFKA_LISTENERS=PRIVATE://:9092,CONTROLLER://:9093,LOCAL://:19092 \
  -e "KAFKA_ADVERTISED_LISTENERS=PRIVATE://$private_ip:9092,LOCAL://localhost:19092" \
  -e KAFKA_LISTENER_SECURITY_PROTOCOL_MAP=PRIVATE:PLAINTEXT,CONTROLLER:PLAINTEXT,LOCAL:PLAINTEXT \
  -e KAFKA_INTER_BROKER_LISTENER_NAME=PRIVATE \
  -e KAFKA_CONTROLLER_LISTENER_NAMES=CONTROLLER \
  -e KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR=1 \
  -e KAFKA_TRANSACTION_STATE_LOG_REPLICATION_FACTOR=1 \
  -e KAFKA_TRANSACTION_STATE_LOG_MIN_ISR=1 \
  -e KAFKA_LOG_RETENTION_HOURS=24 \
  -e 'KAFKA_HEAP_OPTS=-Xms256m -Xmx512m' "$kafka_image"

docker run -d --name cloudploy-redis --restart unless-stopped \
  -p "$private_ip:6379:6379" redis:7-alpine

for attempt in {1..15}; do
  if timeout 10s docker exec cloudploy-kafka /opt/kafka/bin/kafka-topics.sh \
    --bootstrap-server localhost:19092 --create --if-not-exists \
    --topic deployment-logs --partitions 1 --replication-factor 1 && \
    docker exec cloudploy-redis redis-cli ping | grep -qx PONG; then
    exit 0
  fi
  sleep 3
done

echo 'Demo log brokers did not become ready' >&2
exit 1
