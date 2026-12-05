// One plain message for "the node could not be reached", shared by every page, instead of the
// browser's own words ("Failed to fetch", "NetworkError when attempting to fetch resource.").
export const OFFLINE = 'Could not reach a Koinos node. Check your internet, then try again in a minute.';

const NETWORK = /failed to fetch|fetch failed|networkerror|load failed|could not (?:connect|reach)|no node answered|node did not answer|no answer from the node|no answer within|timed? ?out|internet ?disconnected|ECONNREFUSED|ENOTFOUND/i;

export const messageOf = (error) => String(error?.message ?? error ?? '');

/** True when the error means the node (or the internet) could not be reached. */
export const isNetworkError = (error) => NETWORK.test(messageOf(error));

/** What to show for an error: OFFLINE for a network problem, else `prefix` + the message (cut short). */
export function plainError(error, prefix = '') {
  if (isNetworkError(error)) return OFFLINE;
  return `${prefix}${messageOf(error).slice(0, 300)}`;
}
