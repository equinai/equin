import type { MachinePluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { createImageRequestEndpoint } from "../core";
import { generateImageTool } from "./internal/tool";
import { handleCreateImageRequest } from "./internal/create-request";
import { imageGenRunJob } from "./internal/run-job";

export { generateImageTool } from "./internal/tool";

export default {
  description:
    "Image records, desktop half: the Studio's generate endpoint (POST /api/image-gen/requests — declared needsMachine: a generation calls a provider with an account, which lives on the computer; its requests run as image-gen.run, this half's supervised job: each request's provider call in a detached child that outlives the backend) and the generate_image MCP tool — makes a request from this conversation (the origin rule: studio when the conversation already holds a Studio request, else agent) and waits on its run (Mcp.runTool: the request's image-gen.run, a detached child — answered with the request id at once when the backend is swapped out, and joined, never run twice, when called again with it), then answers one image block per image (a copy of at most 1280 px, made with Bun.Image through host-fs/image) plus a JSON summary of each image's id, attachment URL and file on disk. References may be img-… ids, attachment uuids or image files the agent can read. Its description lists the catalog's models with their prices, the default, and the month's spend.",
  register: [generateImageTool, imageGenRunJob],
  httpRoutes: {
    [createImageRequestEndpoint.route]: handleCreateImageRequest,
  },
} satisfies MachinePluginDefinition;
