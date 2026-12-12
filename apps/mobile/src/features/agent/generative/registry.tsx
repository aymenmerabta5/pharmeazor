import { defineRegistry } from "@json-render/react-native";
import { agentAnswerCatalog } from "./catalog";
import { AgentAnswerSection } from "./agent-answer-section";
import { AgentAnswerStack } from "./agent-answer-stack";
import { AgentGroundingAlert } from "./agent-grounding-alert";
import { AgentInteractionAbsence } from "./agent-interaction-absence";
import { AgentInteractionAlert } from "./agent-interaction-alert";
import { AgentLimitNotice } from "./agent-limit-notice";
import { AgentMedicineIdentity } from "./agent-medicine-identity";
import { AgentSourceConflictList } from "./agent-source-conflict-list";
import { AgentSourceGapNotice } from "./agent-source-gap-notice";
import { AgentSourceList } from "./agent-source-list";
import { AgentWithheldNotice } from "./agent-withheld-notice";

/**
 * The mobile renderers for the shared answer catalog.
 *
 * Every block is a semantic component. There is deliberately no generic HTML,
 * Markdown, or style block: a string from the model can only arrive as the
 * body of a section or as data inside a validated block.
 */
export const agentAnswerRegistry = defineRegistry(agentAnswerCatalog, {
  components: {
    AnswerStack: AgentAnswerStack,
    AnswerSection: AgentAnswerSection,
    GroundingAlert: AgentGroundingAlert,
    WithheldNotice: AgentWithheldNotice,
    InteractionAlert: AgentInteractionAlert,
    InteractionAbsence: AgentInteractionAbsence,
    MedicineIdentity: AgentMedicineIdentity,
    SourceConflictList: AgentSourceConflictList,
    SourceList: AgentSourceList,
    SourceGapNotice: AgentSourceGapNotice,
    LimitNotice: AgentLimitNotice,
  },
}).registry;
