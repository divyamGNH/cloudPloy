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
