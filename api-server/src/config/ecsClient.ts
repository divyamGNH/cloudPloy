import { ECSClient } from "@aws-sdk/client-ecs";

export function createECSClient(region: string): ECSClient {
  return new ECSClient({ region });
}
