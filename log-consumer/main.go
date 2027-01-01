package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/ClickHouse/clickhouse-go/v2"
	"github.com/goccy/go-json"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joho/godotenv"
	"github.com/twmb/franz-go/pkg/kgo"
)

type Config struct {
	brokers       []string
	postgresURL   string
	clickhouseDSN string
}

// These fields match the JSON that log-forwarder sends to Kafka.
type logEvent struct {
	ID        string `json:"id"`
	Timestamp int64  `json:"timestamp"`
	Message   string `json:"message"`
	LogGroup  string `json:"logGroup"`
	LogStream string `json:"logStream"`
}

func getConfig() (Config, error) {
	cfg := Config{
		postgresURL:   strings.TrimSpace(os.Getenv("POSTGRES_URL")),
		clickhouseDSN: strings.TrimSpace(os.Getenv("CLICKHOUSE_DSN")),
	}

	for _, broker := range strings.Split(os.Getenv("KAFKA_BROKERS"), ",") {
		if broker = strings.TrimSpace(broker); broker != "" {
			cfg.brokers = append(cfg.brokers, broker)
		}
	}
	if len(cfg.brokers) == 0 || cfg.postgresURL == "" || cfg.clickhouseDSN == "" {
		return Config{}, fmt.Errorf("set KAFKA_BROKERS, DATABASE_URL, and CLICKHOUSE_DSN")
	}

	return cfg, nil
}

// Inserts the logs into clickhouse
func insertLogs(ctx context.Context, pg *pgxpool.Pool, ch clickhouse.Conn, records []*kgo.Record) error {
	batch, err := ch.PrepareBatch(ctx, `
		INSERT INTO deployment_logs
		(deployment_id, phase, event_time, event_id, message, log_group, log_stream)
	`)
	if err != nil {
		return fmt.Errorf("prepare ClickHouse batch: %w", err)
	}
	defer batch.Close()

	// Lines from the same stream share one PostgreSQL lookup per batch.
	deployments := make(map[[2]string]uuid.UUID)

	for _, record := range records {
		var event logEvent
		if err := json.Unmarshal(record.Value, &event); err != nil {
			return fmt.Errorf("decode partition %d offset %d: %w",
				record.Partition, record.Offset, err)
		}
		if event.ID == "" || event.LogGroup == "" || event.LogStream == "" {
			return fmt.Errorf("missing log identity at partition %d offset %d",
				record.Partition, record.Offset)
		}

		key := [2]string{event.LogGroup, event.LogStream}
		deploymentID, found := deployments[key]
		if !found {
			deploymentID, err = findDeploymentID(ctx, pg, event.LogGroup, event.LogStream)
			if err != nil {
				return err
			}
			deployments[key] = deploymentID
		}

		if err := batch.Append(
			deploymentID, "build", time.UnixMilli(event.Timestamp).UTC(),
			event.ID, event.Message, event.LogGroup, event.LogStream,
		); err != nil {
			return fmt.Errorf("append log %s: %w", event.ID, err)
		}
	}

	if err := batch.Send(); err != nil {
		return fmt.Errorf("insert ClickHouse batch: %w", err)
	}
	return nil
}

func consumeKafkaLogs(ctx context.Context, consumer *kgo.Client, pg *pgxpool.Pool, ch clickhouse.Conn) error {
	for ctx.Err() == nil {
		fetches := consumer.PollRecords(ctx, 100)
		if ctx.Err() != nil {
			return nil
		}

		if err := fetches.Err(); err != nil {
			return fmt.Errorf("Error reading from kafka : %w", err)
		}

		records := fetches.Records()
		if len(records) == 0 {
			consumer.AllowRebalance()
			continue
		}

		batchCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
		err := insertLogs(batchCtx, pg, ch, records)
		if err == nil {
			if commitErr := consumer.CommitRecords(batchCtx, records...); commitErr != nil {
				err = fmt.Errorf("Error commiting kafka offset : %w", commitErr)
			}
		}

		cancel()
		consumer.AllowRebalance()

		if err != nil {
			return err
		}
		log.Printf("Stored and commited %d log lines", len(records))
	}

	return nil
}

func run(ctx context.Context, cfg Config) error {
	// Make the postgres connection.
	pg, err := pgxpool.New(ctx, cfg.postgresURL)
	if err != nil {
		return fmt.Errorf("configure PostgreSQL: check DATABASE_URL")
	}
	defer pg.Close()

	// Make the clickhouse connection.
	options, err := clickhouse.ParseDSN(cfg.clickhouseDSN)
	if err != nil {
		return fmt.Errorf("invalid CLICKHOUSE_DSN")
	}
	ch, err := clickhouse.Open(options)
	if err != nil {
		return fmt.Errorf("configure ClickHouse: %w", err)
	}
	defer ch.Close()

	// Define the kafka client for consumer.
	consumer, err := kgo.NewClient(
		kgo.SeedBrokers(cfg.brokers...),
		kgo.ConsumeTopics("deployment-logs"),
		kgo.ConsumerGroup("cloudploy-log-ingestor"),
		kgo.ConsumeResetOffset(kgo.NewOffset().AtStart()),
		kgo.DisableAutoCommit(),
		kgo.BlockRebalanceOnPoll(),
	)
	if err != nil {
		return fmt.Errorf("configure Kafka: %w", err)
	}
	defer consumer.CloseAllowingRebalance()

	return consumeKafkaLogs(ctx, consumer, pg, ch)
}

func main() {
	log.Printf("Log consumer has started (topic=deployment-logs group=cloudploy-log-ingestor)")

	// Load the env for go.
	if err := godotenv.Load(); err != nil && !errors.Is(err, os.ErrNotExist) {
		log.Fatalf("load .env: %v", err)
	}

	cfg, err := getConfig()
	if err != nil {
		log.Fatal(err)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if err := run(ctx, cfg); err != nil {
		log.Fatal(err)
	}
}
