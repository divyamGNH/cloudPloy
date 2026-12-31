package main

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"fmt"
	"log"

	"github.com/aws/aws-lambda-go/events"
	"github.com/aws/aws-lambda-go/lambda"
	"github.com/redis/go-redis/v9"
	"github.com/twmb/franz-go/pkg/kgo"
	"github.com/twmb/franz-go/pkg/sasl/plain"
	"github.com/twmb/franz-go/pkg/sasl/scram"
)

func newKafkaClient(cfg Config) (*kgo.Client, error) {
	options := []kgo.Opt{kgo.SeedBrokers(cfg.KafkaBrokers...)}
	if cfg.KafkaTLS {
		options = append(options, kgo.DialTLSConfig(&tls.Config{MinVersion: tls.VersionTLS12}))
	}
	switch cfg.KafkaSASLMechanism {
	case "PLAIN":
		auth := plain.Auth{User: cfg.KafkaUsername, Pass: cfg.KafkaPassword}
		options = append(options, kgo.SASL(auth.AsMechanism()))
	case "SCRAM-SHA-256", "SCRAM-SHA-512":
		auth := scram.Auth{User: cfg.KafkaUsername, Pass: cfg.KafkaPassword}
		if cfg.KafkaSASLMechanism == "SCRAM-SHA-256" {
			options = append(options, kgo.SASL(auth.AsSha256Mechanism()))
		} else {
			options = append(options, kgo.SASL(auth.AsSha512Mechanism()))
		}
	}
	return kgo.NewClient(options...)
}

func newRedisClient(cfg Config) (*redis.Client, error) {
	options, err := redis.ParseURL(cfg.RedisURL)
	if err != nil {
		return nil, fmt.Errorf("REDIS_URL must be a valid redis:// or rediss:// URL")
	}
	options.ContextTimeoutEnabled = true
	return redis.NewClient(options), nil
}

// Helps in persistent log storage to Clickhouse.
func publishLogsToKafka(ctx context.Context, client *kgo.Client, topic string, batch events.CloudwatchLogsData) error {
	if len(batch.LogEvents) == 0 {
		return nil
	}

	// Define the key which kafka uses to determine which partition does a particular message belong to.
	key, err := json.Marshal([3]string{batch.Owner, batch.LogGroup, batch.LogStream})
	if err != nil {
		return fmt.Errorf("Error encoding kafka key : %w", err)
	}

	// Convert the batch into records.
	records := make([]*kgo.Record, 0, len(batch.LogEvents))
	for _, line := range batch.LogEvents {
		value, err := json.Marshal(map[string]any{
			"accountId": batch.Owner,
			"logGroup":  batch.LogGroup,
			"logStream": batch.LogStream,
			"id":        line.ID,
			"timestamp": line.Timestamp,
			"message":   line.Message,
		})

		if err != nil {
			return fmt.Errorf("encode log event %s: %w", line.ID, err)
		}

		records = append(records, &kgo.Record{
			Topic: topic,
			Key:   key,
			Value: value,
		})
	}

	// Send the log records to kafka.
	if err := client.ProduceSync(ctx, records...).FirstErr(); err != nil {
		return fmt.Errorf("Error publishing logs to kafka : %w", err)
	}

	return nil
}

// Helps in liveTail of the logs.
func publishLogsToRedis(ctx context.Context, client *redis.Client, batch events.CloudwatchLogsData) error {
	// Use the same source identity as the Kafka key.
	// Will be used to identify the channel correctly.
	key, err := json.Marshal([3]string{batch.Owner, batch.LogGroup, batch.LogStream})
	if err != nil {
		return fmt.Errorf("encode Redis channel key: %w", err)
	}

	payload, err := json.Marshal(map[string]any{
		"accountId": batch.Owner,
		"logGroup":  batch.LogGroup,
		"logStream": batch.LogStream,
		"events":    batch.LogEvents,
	})
	if err != nil {
		return fmt.Errorf("encode Redis log batch: %w", err)
	}

	return client.Publish(ctx, "logs:"+string(key), payload).Err()
}

func handler(ctx context.Context, event events.CloudwatchLogsEvent, kafkaClient *kgo.Client, topic string, redisClient *redis.Client) error {
	// Returns a CloudwatchLogs event.
	batch, err := event.AWSLogs.Parse()
	if err != nil {
		return fmt.Errorf("Error decoding cloudwatch log batch : %w", err)
	}

	// Other alternative is control_message which is a probe message which Cloudwatch can send to find out if the lambda is reachable or not. Else it is a data message which contains logs.
	if batch.MessageType != "DATA_MESSAGE" {
		return nil
	}

	err = publishLogsToKafka(ctx, kafkaClient, topic, batch)
	if err != nil {
		return err
	}

	err = publishLogsToRedis(ctx, redisClient, batch)
	if err != nil {
		log.Printf("Redis publish failed after Kafka accepted the batch: %v", err)
	}

	return nil
}

func main() {
	cfg, err := getConfig()
	if err != nil {
		log.Fatal(err)
	}

	// Create the kafka client.
	kafkaClient, err := newKafkaClient(cfg) // Add TLS and authentication options here for a hosted broker.
	if err != nil {
		log.Fatal(err)
	}
	defer kafkaClient.Close()

	// Define the redis client.
	redisClient, err := newRedisClient(cfg)
	if err != nil {
		log.Fatal(err)
	}
	defer redisClient.Close()

	lambda.Start(func(ctx context.Context, event events.CloudwatchLogsEvent) error {
		return handler(ctx, event, kafkaClient, cfg.KafkaLogTopic, redisClient)
	})
}
