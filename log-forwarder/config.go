package main

import (
	"fmt"
	"os"
	"strconv"
	"strings"
)

type Config struct {
	KafkaBrokers       []string
	KafkaLogTopic      string
	KafkaTLS           bool
	KafkaUsername      string
	KafkaPassword      string
	KafkaSASLMechanism string
	RedisURL           string
}

func getConfig() (Config, error) {
	cfg := Config{
		KafkaLogTopic:      strings.TrimSpace(os.Getenv("KAFKA_LOG_TOPIC")),
		KafkaUsername:      strings.TrimSpace(os.Getenv("KAFKA_USERNAME")),
		KafkaPassword:      os.Getenv("KAFKA_PASSWORD"),
		KafkaSASLMechanism: strings.ToUpper(strings.TrimSpace(os.Getenv("KAFKA_SASL_MECHANISM"))),
		RedisURL:           strings.TrimSpace(os.Getenv("REDIS_URL")),
	}

	// Accept multiple comma-separated broker addresses.
	for _, broker := range strings.Split(os.Getenv("KAFKA_BROKERS"), ",") {
		if broker = strings.TrimSpace(broker); broker != "" {
			cfg.KafkaBrokers = append(cfg.KafkaBrokers, broker)
		}
	}
	if len(cfg.KafkaBrokers) == 0 {
		return Config{}, fmt.Errorf("KAFKA_BROKERS is required")
	}
	if cfg.RedisURL == "" {
		return Config{}, fmt.Errorf("REDIS_URL is required")
	}
	if cfg.KafkaLogTopic == "" {
		cfg.KafkaLogTopic = "deployment-logs"
	}

	if value := strings.TrimSpace(os.Getenv("KAFKA_TLS")); value != "" {
		enabled, err := strconv.ParseBool(value)
		if err != nil {
			return Config{}, fmt.Errorf("KAFKA_TLS must be true or false")
		}
		cfg.KafkaTLS = enabled
	}

	if (cfg.KafkaUsername == "") != (cfg.KafkaPassword == "") {
		return Config{}, fmt.Errorf("set KAFKA_USERNAME and KAFKA_PASSWORD together")
	}
	if cfg.KafkaUsername != "" {
		if !cfg.KafkaTLS {
			return Config{}, fmt.Errorf("Kafka credentials require KAFKA_TLS=true")
		}
		if cfg.KafkaSASLMechanism == "" {
			cfg.KafkaSASLMechanism = "PLAIN"
		}
	}
	switch cfg.KafkaSASLMechanism {
	case "", "PLAIN", "SCRAM-SHA-256", "SCRAM-SHA-512":
	default:
		return Config{}, fmt.Errorf("unsupported KAFKA_SASL_MECHANISM")
	}
	if cfg.KafkaSASLMechanism != "" && cfg.KafkaUsername == "" {
		return Config{}, fmt.Errorf("KAFKA_SASL_MECHANISM requires Kafka credentials")
	}

	return cfg, nil
}
