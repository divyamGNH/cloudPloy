import * as projectRepository from "../repositories/projectRepo.js";
import { db } from "../db/db.js";
import { withTransaction } from "@cloudploy/deployment-core/query";
import { appError } from "../errors/appError.js";

export async function createProject(userId: string, projectName: string) {
    return await projectRepository.createProject(db, userId, projectName);
}

export async function getAllProjects(userId: string) {
    return await projectRepository.getAllProjectsFromUserId(db, userId);
}

export async function getProject(projectId: string, userId: string) {
    const project = await projectRepository.getProjectFromProjectId(db, projectId, userId);
    if (!project) throw appError("PROJECT_NOT_FOUND");
    return project;
}

export async function deleteProject(projectId: string, userId: string) {
    return withTransaction(db, async (client) => {
        const owned = await projectRepository.lockOwnedProject(client, projectId, userId, "update");
        if (!owned) throw appError("PROJECT_NOT_FOUND");
        const busy = owned ? await projectRepository.projectHasActiveResources(client, projectId) : false;
        if (busy) throw appError("PROJECT_BUSY");
        const project = await projectRepository.deleteProject(client, projectId, userId);
        if (!project) throw appError("PROJECT_NOT_FOUND");
        return project;
    });
}
