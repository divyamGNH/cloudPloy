package main

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

func findDeploymentID(ctx context.Context, pg *pgxpool.Pool, logGroup, logStream string) (uuid.UUID, error) {
	var id string
	err := pg.QueryRow(ctx, `
		SELECT deployment_id
		FROM deployments
		WHERE build_log_group = $1 AND build_log_stream = $2
	`, logGroup, logStream).Scan(&id)
	if err != nil {
		return uuid.Nil, fmt.Errorf("find deployment for stream %q: %w", logStream, err)
	}

	deploymentID, err := uuid.Parse(id)
	if err != nil {
		return uuid.Nil, fmt.Errorf("parse deployment ID: %w", err)
	}
	return deploymentID, nil
}
