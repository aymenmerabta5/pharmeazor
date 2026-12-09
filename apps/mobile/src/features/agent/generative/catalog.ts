import { AGENT_UI_CATALOG } from "@repo/contracts";
import { schema } from "@json-render/react-native";

/**
 * The mobile catalog for the answer spec.
 *
 * The block vocabulary and prop schemas live in `@repo/contracts`, so the web
 * and mobile surfaces validate the same tree. Only the renderers differ.
 */
export const agentAnswerCatalog = schema.createCatalog(AGENT_UI_CATALOG);
