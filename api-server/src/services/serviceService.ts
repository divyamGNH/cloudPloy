import { db } from "../db/db.js";
import { createNewService } from "../repositories/serviceRepo.js";
import * as webServicesRepo from "../repositories/webServicesRepo.js";
import * as staticSitesRepo from "../repositories/staticSiteRepo.js";
import * as environmentVariablesRepo from "../repositories/environmentVariablesRepo.js";
import type { CreateStaticSiteRequest, CreateWebServiceRequest } from "../types/serviceTypes.js";
import type { Service } from "../types/db.js";

export async function createNewWebService(req: CreateWebServiceRequest): Promise<Service> {
	// Create a single connection for the whole transaction.
	const client = await db.connect();

	try {
		// start transaction
		await client.query("BEGIN");

		const service = await createNewService(
			client,
			req.service.serviceName,
			"web_service",
			"active",
			req.service.projectId
		);

		await webServicesRepo.createWebService(
			client,
			service.service_id,
			req.config.githubUrl,
			req.config.language,
			req.config.branch,
			req.config.region,
			req.config.rootDirectory ?? null,
			req.config.buildCommand,
			req.config.startCommand,
			req.config.instanceType ?? "starter"
		);

		if (req.environmentVariables.length > 0) {
			await environmentVariablesRepo.createEnvironmentVariables(
				client,
				service.service_id,
				req.environmentVariables
			);
		}

		// End the transaction.
		await client.query("COMMIT");
		return service;
	} catch (error) {
		await client.query("ROLLBACK");
		throw error;
	} finally {
		// Release the connection.
		client.release();
	}
}

export async function createStaticSite(req: CreateStaticSiteRequest): Promise<Service> {
	const client = await db.connect();

	try {
		await client.query("BEGIN");

		const service = await createNewService(
			client,
			req.service.serviceName,
			"static_site",
			"active",
			req.service.projectId
		);

		await staticSitesRepo.createStaticSite(
			client,
			service.service_id,
			req.config.githubUrl,
			req.config.branch,
			req.config.rootDirectory ?? null,
			req.config.buildCommand
		);

		if (req.environmentVariables.length > 0) {
			await environmentVariablesRepo.createEnvironmentVariables(
				client,
				service.service_id,
				req.environmentVariables
			);
		}

		await client.query("COMMIT");
		return service;
	} catch (error) {
		await client.query("ROLLBACK");
		throw error;
	} finally {
		client.release();
	}
}
