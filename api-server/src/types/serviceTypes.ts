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