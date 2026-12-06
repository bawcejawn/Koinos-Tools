// TEST ONLY, never published: an old-style token whose transfer answers "false" instead of failing.
// In protobuf a false answer is empty bytes, so every call here "succeeds" with an empty result and
// moves nothing. The page must notice that no transfer event came out.
import { System } from "@koinos/sdk-as";

System.exit(0, new Uint8Array(0));
