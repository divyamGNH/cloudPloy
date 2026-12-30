package main

import (
	"context"
	"log"
	"time"

	"github.com/twmb/franz-go/pkg/kgo"
)

// Basically test if the go can reach the local kafka running on the machine or not.
func main() {
	// Connect to the local kafka client running on my machine.
	client, err := kgo.NewClient(kgo.SeedBrokers("localhost:9092"))
	if err != nil {
		log.Fatal(err)
	}

	defer client.Close()

	// Give the publish up to 10 seconds to finish.
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	// Fake log to a test topic.
	record := &kgo.Record{
		Topic: "deployment-logs-smoke",
		Key:   []byte("demo-source"),
		Value: []byte(`{"id":"demo-1","message":"hello from Go"}`),
	}

	// Try to send the fake log to the topic.
	if err := client.ProduceSync(ctx, record).FirstErr(); err != nil {
		log.Fatalf("Kafka publish failed : %v", err)
	}

	log.Println("Published one test log succesfully to deployment-log-smoke")
}
