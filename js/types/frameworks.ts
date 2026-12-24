// Only compiled: the integrations have to fit the types of the frameworks.
import { Offload } from "@strands-agents/sdk/context-manager";
import { toolSearch } from "ai";
import { search } from "toolcue/ai";
import { searchStrategy } from "toolcue/strands";

toolSearch({ search });
Offload.defer("toolSpecs", { search: "client", searchStrategy });
