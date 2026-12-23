export const errorCatalog = {
  INTERNAL_ERROR: { status: 500, message: "An internal error occurred." },
  AUTH_REQUIRED: { status: 401, message: "Authentication is required." },
  INVALID_TOKEN: { status: 401, message: "The session is invalid or expired." },
  INVALID_CREDENTIALS: { status: 401, message: "The email or password is incorrect." },
  INVALID_REQUEST: { status: 400, message: "The request is invalid." },
  ROUTE_NOT_FOUND: { status: 404, message: "The requested route was not found." },
  PROJECT_NOT_FOUND: { status: 404, message: "Project not found." },
  SERVICE_NOT_FOUND: { status: 404, message: "Service not found." },
  SERVICE_INACTIVE: { status: 409, message: "The service is not active." },
  DEPLOYMENT_NOT_FOUND: { status: 404, message: "Deployment not found." },
  RESOURCE_CONFLICT: { status: 409, message: "The resource already exists." },
  PROJECT_BUSY: { status: 409, message: "The project still has active deployment resources." },
  SERVICE_BUSY: { status: 409, message: "The service already has an active deployment." },
  BUILD_SETTINGS_MISSING: { status: 409, message: "Build settings are missing." },
  BUILDER_UNAVAILABLE: { status: 503, message: "The deployment builder is unavailable." },
  COMMIT_NOT_FOUND: { status: 422, message: "The configured Git commit could not be resolved." },
  COMMIT_CHANGED: { status: 422, message: "The branch changed before the deployment started." },
  GITHUB_DEPLOY_DISABLED: { status: 422, message: "GitHub deployments are disabled for this service." },
  DUPLICATE_DEPLOYMENT: { status: 422, message: "This commit already has a deployment." },
  DEPLOYMENT_STATUS_UNAVAILABLE: { status: 503, message: "Deployment status is temporarily unavailable." },
  DEPLOYMENT_TIMEOUT: { status: 504, message: "The deployment is still in progress." },
  LOGS_UNAVAILABLE: { status: 503, message: "Deployment logs are temporarily unavailable." },
  WEBHOOK_UNAVAILABLE: { status: 503, message: "GitHub webhooks are not configured." },
  WEBHOOK_UNAUTHORIZED: { status: 401, message: "The webhook signature is invalid." },
} as const;

export type ErrorCode = keyof typeof errorCatalog;

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;

  constructor(code: ErrorCode, options?: ErrorOptions) {
    const definition = errorCatalog[code];
    super(definition.message, options);
    this.name = "AppError";
    this.code = code;
    this.status = definition.status;
  }
}

export function appError(code: ErrorCode, cause?: unknown) {
  return new AppError(code, cause === undefined ? undefined : { cause });
}
