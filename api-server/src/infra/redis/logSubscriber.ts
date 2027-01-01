import { createClient } from "redis";

type LogSource = {
    accountId : string, 
    logGroup : string,
    logStream : string,
}

// This is a factory function returns 2 functions.
export async function createLogSubscriber(redisUrl : string) {
    const client = createClient({url : redisUrl});

    client.on("error", (error)=>console.log("Redis subscriber error", error));
    await client.connect();

    return {
        // subscribes to the publisher as well as returns the unsubscribe funtion.
        async subscriber(source : LogSource, onBatch : (message: string) => void) {
            const channel = `logs:${JSON.stringify([
                source.accountId,
                source.logGroup,
                source.logStream,
            ])}`;

            const listener = (message: string) => onBatch(message);

            await client.subscribe(channel, listener);

            return () => client.unsubscribe(channel, listener);
        },

        // closes the client indirectly.
        close : () => client.close(),
    }
}