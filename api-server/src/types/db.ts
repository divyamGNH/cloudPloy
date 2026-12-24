export type { ServiceType, ServiceStatus, DeploymentStatus, InstanceType, Service, StaticSite, WebService, Deployment, CurrentDeployment, EnvironmentVariable } from "@cloudploy/deployment-core/db-types";

export interface User {
    user_id: string;
    name : string;
    email: string;
    password_hash: string;
    created_at: Date;
    updated_at: Date;
}

export interface Project {
    project_id: string;
    project_name: string;
    user_id: string;
    created_at: Date;
    updated_at: Date;
}
