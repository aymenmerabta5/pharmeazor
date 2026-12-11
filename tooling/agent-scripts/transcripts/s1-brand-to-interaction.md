# Agent script transcript - S1 - brand to register (DCI) to interaction check

- Script: `s1-brand-to-interaction` (`apps/harness/evals/agent-scripts/s1-brand-to-interaction.eval.ts`)
- Recorded: 2026-12-10T20:35:24.215Z
- Session: `wrun_01M9GTN5EAFPQRWNX6VB1YSSE7`
- Mode: real tools (no tool stubs)
- Model: provider `openrouter`, id `openrouter/free` (credentials never printed)

## Prompt (verbatim)

```text
Le DOLIPRANE 500 mg est-il enregistré en Algérie et quelle est sa DCI ? Vérifie ensuite si cette substance interagit avec la warfarine ; si tu n'obtiens pas la DCI, fais quand même la vérification avec le nom de la marque.
```

## Scope: what is real and what is stubbed

REAL in this run:

- the model's planning, tool choice, argument construction and final answer;
- the Eve agent loop, tool input validation, the citation guard and answer assembly;
- every tool's own `execute`: principal resolution from the session, the signed internal envelope, the HTTP call to the running application and the application route.

STUBBED in this run:

- nothing: each tool call executed its real implementation.

NOT EXERCISED / UNAVAILABLE in this environment:

- The project's backing services are not running in this environment: no project Postgres (port 5434), no embedding server, no Neo4j and no Docker daemon. The Next.js application runs on port 3000, so a network tool reaches it and it reports its own unavailability instead of returning register or Thesaurus rows.

## Tool calls (verbatim, in order)

### 1. `lookup_algerian_registry` - failed

- callId: `call_b971fccc8b72c891_2` (turn 0)
- settled outcome: `failed`
- error: `Product register lookup failed (HTTP 503): REGISTRY_UNAVAILABLE: The product register is unavailable. Do not answer from memory.`
- arguments:

```json
{
  "query": "DOLIPRANE",
  "kind": "brand",
  "limit": 25
}
```

- result:

```json
"Product register lookup failed (HTTP 503): REGISTRY_UNAVAILABLE: The product register is unavailable. Do not answer from memory."
```

### 2. `check_interaction` - failed

- callId: `call_b5b979415c326e7d_2` (turn 0)
- settled outcome: `failed`
- error: `Thesaurus interaction lookup failed (HTTP 503): INTERACTION_UNAVAILABLE: The interaction table is unavailable. Do not answer from memory.`
- arguments:

```json
{
  "a": "DOLIPRANE",
  "b": "warfarine"
}
```

- result:

```json
"Thesaurus interaction lookup failed (HTTP 503): INTERACTION_UNAVAILABLE: The interaction table is unavailable. Do not answer from memory."
```

### 3. `search_medical_corpus` - failed

- callId: `call_b5b979415c326e7d_3` (turn 0)
- settled outcome: `failed`
- error: `Medical corpus retrieval failed (HTTP 502): RETRIEVAL_EMBEDDING_FAILED: Embedding request failed: fetch failed`
- arguments:

```json
{
  "query": "paracétamol warfarine interaction",
  "limit": 6,
  "sectionCodes": ["interactions"]
}
```

- result:

```json
"Medical corpus retrieval failed (HTTP 502): RETRIEVAL_EMBEDDING_FAILED: Embedding request failed: fetch failed"
```

### 4. `lookup_algerian_registry` - failed

- callId: `call_2b9218db0ede0c35_2` (turn 0)
- settled outcome: `failed`
- error: `Product register lookup failed (HTTP 503): REGISTRY_UNAVAILABLE: The product register is unavailable. Do not answer from memory.`
- arguments:

```json
{
  "query": "DOLIPRANE",
  "kind": "brand",
  "limit": 10
}
```

- result:

```json
"Product register lookup failed (HTTP 503): REGISTRY_UNAVAILABLE: The product register is unavailable. Do not answer from memory."
```

### 5. `check_interaction` - failed

- callId: `call_2b9218db0ede0c35_3` (turn 0)
- settled outcome: `failed`
- error: `Thesaurus interaction lookup failed (HTTP 503): INTERACTION_UNAVAILABLE: The interaction table is unavailable. Do not answer from memory.`
- arguments:

```json
{
  "a": "DOLIPRANE",
  "b": "warfarine"
}
```

- result:

```json
"Thesaurus interaction lookup failed (HTTP 503): INTERACTION_UNAVAILABLE: The interaction table is unavailable. Do not answer from memory."
```

### 6. `lookup_algerian_registry` - failed

- callId: `call_c866351fdeb169d7_2` (turn 0)
- settled outcome: `failed`
- error: `Product register lookup failed (HTTP 503): REGISTRY_UNAVAILABLE: The product register is unavailable. Do not answer from memory.`
- arguments:

```json
{
  "query": "DOLIPRANE",
  "kind": "brand",
  "limit": 25,
  "includeWithdrawn": true
}
```

- result:

```json
"Product register lookup failed (HTTP 503): REGISTRY_UNAVAILABLE: The product register is unavailable. Do not answer from memory."
```

### 7. `check_interaction` - failed

- callId: `call_fab79a2109c6100f_2` (turn 0)
- settled outcome: `failed`
- error: `Thesaurus interaction lookup failed (HTTP 503): INTERACTION_UNAVAILABLE: The interaction table is unavailable. Do not answer from memory.`
- arguments:

```json
{
  "a": "DOLIPRANE",
  "b": "warfarine"
}
```

- result:

```json
"Thesaurus interaction lookup failed (HTTP 503): INTERACTION_UNAVAILABLE: The interaction table is unavailable. Do not answer from memory."
```

### 8. `search_medical_corpus` - failed

- callId: `call_fab79a2109c6100f_3` (turn 0)
- settled outcome: `failed`
- error: `Medical corpus retrieval failed (HTTP 502): RETRIEVAL_EMBEDDING_FAILED: Embedding request failed: fetch failed`
- arguments:

```json
{
  "query": "paracetamol warfarine interaction",
  "limit": 6,
  "sectionCodes": ["interactions"]
}
```

- result:

```json
"Medical corpus retrieval failed (HTTP 502): RETRIEVAL_EMBEDDING_FAILED: Embedding request failed: fetch failed"
```

## Final reply

```text
**(a) Réponse courte**
Je ne peux pas confirmer l’enregistrement du DOLIPRANE 500 mg, sa DCI, ni l’existence ou l’absence d’une interaction avec la warfarine : le registre algérien et le thésaurus d’interactions sont indisponibles.

**(b) Explication**
La recherche au registre pour la marque « DOLIPRANE » a échoué à plusieurs reprises avec l’erreur `REGISTRY_UNAVAILABLE` (HTTP 503), demandant de ne pas répondre de mémoire. Comme demandé, j’ai ensuite tenté la vérification d’interaction directement avec « DOLIPRANE » face à « warfarine », mais cette recherche a également échoué avec `INTERACTION_UNAVAILABLE` (HTTP 503). Une recherche dans le corpus médical sur l’interaction paracétamol–warfarine a échoué avec `RETRIEVAL_EMBEDDING_FAILED` (HTTP 502). Aucune DCI, aucun niveau d’interaction et aucun statut d’enregistrement n’ont donc été obtenus.

**(c) Sources**
Aucune source citée : aucun passage du corpus ni ligne de registre n’a été retourné.

**(d) Confiance et limites**
Confiance **low**. Les outils de registre, d’interaction et de corpus étaient indisponibles lors des tentatives répétées. Cette absence de résultat ne prouve ni que le produit n’est pas enregistré, ni qu’il n’existe pas d’interaction avec la warfarine. Une nouvelle vérification sera nécessaire lorsque ces services seront rétablis.
```

---

Generated by the eval from the recorded turn. Re-running the script replaces this file.
