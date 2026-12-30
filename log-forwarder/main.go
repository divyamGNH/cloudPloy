package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"strings"

	"github.com/aws/aws-lambda-go/events"
	"github.com/aws/aws-lambda-go/lambda"
	"github.com/twmb/franz-go/pkg/kgo"
)

func publishLogsToKafka(ctx context.Context, client *kgo.Client, batch events.CloudwatchLogsData) error {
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
			Topic: "deployment-logs",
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

func handler(ctx context.Context, event events.CloudwatchLogsEvent, client *kgo.Client) error {
	// Returns a CloudwatchLogs event.
	batch, err := event.AWSLogs.Parse()
	if err != nil {
		return fmt.Errorf("Error decoding cloudwatch log batch : %w", err)
	}

	// Other alternative is control_message which is a probe message which Cloudwatch can send to find out if the lambda is reachable or not. Else it is a data message which contains logs.
	if batch.MessageType != "DATA_MESSAGE" {
		return nil
	}

	err = publishLogsToKafka(ctx, client, batch)
	if err != nil {

	}

	return nil
}

func main() {
	brokers := os.Getenv("KAFKA_BROKERS")
	if brokers == "" {
		log.Fatal("KAFKA_BROKERS is required field in the env")
	}

	// Create the kafka client.
	// Reused with in the same lambda function.
	// Kafka brokers basically tell what is the location of kafka.
	client, err := kgo.NewClient(kgo.SeedBrokers(strings.Split(brokers, ",")...)) // Add TLS and authentication options here for a hosted broker.
	if err != nil {
		log.Fatal(err)
	}

	lambda.Start(func(ctx context.Context, event events.CloudwatchLogsEvent) error {
		return handler(ctx, event, client)
	})
}
