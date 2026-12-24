import { spawn } from "node:child_process";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import fs from "node:fs";
import path from "node:path";
import mime from "mime-types";
import "dotenv/config";

const s3 = new S3Client({ region: process.env.AWS_REGION || "ap-south-1" });

function run(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, stdio: "inherit" });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} exited with code ${code}`));
    });
  });
}

async function buildAndUpload() {
  const { PROJECT_ID, DEPLOYMENT_ID } = process.env;
  if (!PROJECT_ID || !DEPLOYMENT_ID) throw new Error("Missing deployment identifiers");

  const checkout = fs.realpathSync("/home/app/output");
  const root = fs.realpathSync(path.resolve(checkout, process.env.PROJECT_ROOT || "."));
  if (root !== checkout && !root.startsWith(`${checkout}${path.sep}`)) {
    throw new Error("The build root must stay inside the repository");
  }
  const variables = JSON.parse(process.env.CLOUDPLOY_BUILD_ENV || "{}") as Record<string, string>;
  const buildEnv = { PATH: process.env.PATH, HOME: process.env.HOME, CI: process.env.CI, ...variables };
  await run("npm", ["install"], root, buildEnv);
  await run("sh", ["-c", process.env.BUILD_COMMAND || "npm run build"], root, buildEnv);

  const output = path.resolve(root, process.env.PUBLISH_DIRECTORY || "dist");
  if (!output.startsWith(`${root}${path.sep}`) || !fs.existsSync(output) ||
      !fs.lstatSync(output).isDirectory() || fs.realpathSync(output) !== output) {
    throw new Error("The publish directory must exist inside the build root");
  }
  if (!fs.lstatSync(path.join(output, "index.html")).isFile()) {
    throw new Error("The static build must contain an index.html file");
  }
  for (const file of fs.readdirSync(output, { recursive: true, encoding: "utf8" })) {
    const filePath = path.join(output, file);
    if (!fs.lstatSync(filePath).isFile() || fs.realpathSync(filePath) !== filePath) continue;
    await s3.send(new PutObjectCommand({
      Bucket: process.env.STATIC_ARTIFACT_BUCKET || "bucket.divyam.vercell",
      Key: `outputs/Project:${PROJECT_ID}/Deployment:${DEPLOYMENT_ID}/${file}`,
      Body: fs.createReadStream(filePath),
      ContentType: mime.lookup(filePath) || "application/octet-stream",
    }));
  }
}

buildAndUpload().catch((error) => {
  console.error("Static build failed:", error);
  process.exitCode = 1;
});
