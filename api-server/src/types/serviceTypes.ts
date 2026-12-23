// These are request DTO's (Data Transfer Objects) used to decode the body sent by the frontend 

export interface GenericService {
    serviceName: string;
    projectId: string;
}

export interface WebService {
    githubUrl: string;
    language: string;
    branch: string;
    region: string;
    rootDirectory?: string | null;
    buildCommand: string;
    startCommand: string;
    instanceType?: string;
    autoDeploy?: boolean;
}

export interface StaticSite {
    githubUrl: string;
    branch: string;
    rootDirectory?: string | null;
    buildCommand: string;
    autoDeploy?: boolean;
}

export interface EnvVar {
    key: string;
    value: string;
}

export type BuildConfig = {
    githubUrl: string;
    branch: string;
    rootDirectory: string;
    buildCommand: string;
    publishDirectory: string;
    startCommand: string;
    runtime: string;
};

export type CreateServiceDeploymentCommand = {
    userId: string;
    kind: import("./db.js").ServiceType;
    projectId: string;
    serviceName: string;
    config: BuildConfig;
    variables: EnvVar[];
};

export type QuickDeploymentCommand = {
    userId: string;
    kind: import("./db.js").ServiceType;
    config: BuildConfig;
    variables: EnvVar[];
};

export type ExistingServiceDeploymentCommand = {
    userId: string;
    serviceId: string;
    projectId?: string;
};

export type GithubDeploymentCommand = {
    userId: string;
    serviceId: string;
    projectId: string;
    kind: import("./db.js").ServiceType;
    expectedCommit: string;
};

export type SaveBuildSettingsCommand = {
    userId: string;
    projectId: string;
    serviceId: string;
    config: BuildConfig;
    variables?: EnvVar[];
};

export interface CreateWebServiceRequest {
    service: GenericService;
    config: WebService;
    environmentVariables: EnvVar[];
}

export interface CreateStaticSiteRequest {
    service: GenericService;
    config: StaticSite;
    environmentVariables: EnvVar[];
}
