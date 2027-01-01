/* Site settings. Leave adsenseClient empty to run without ads.
   adsenseClient: the publisher id from AdSense, in the form "ca-pub-0000000000000000".
   adSlotRail:    the id of a display ad unit for the panel beside the results.
   contact:       a link shown on the About page, e.g. "mailto:name@example.com" or a URL. Empty hides the line.
   amazonTag:     the Amazon Associates store id, e.g. "example-20". Links to Amazon carry it, and the page shows the
                  sentence the program requires. Empty leaves the links plain.
   dataVersion:   change after rebuilding data/ so browsers fetch the new files.
   favCounter:    a counting service for "starred by N players", or null to leave the count off. Favorites themselves need
                  no service: they are kept in each browser. The form is { url: "https://abacus.jasoncameron.dev",
                  namespace: "a-name-of-your-own" }; the service must answer GET <url>/hit/<namespace>/<word> and
                  GET <url>/get/<namespace>/<word> with { "value": n }, and 404 for a word never counted. With it set,
                  a browser that stars a word for the first time tells the service which word it was. Such a count can
                  be raised by anyone and cannot be lowered, and the About page then says that the service is used. */
window.BR_CONFIG = { adsenseClient: "", adSlotRail: "", contact: "", amazonTag: "", dataVersion: "27613489", favCounter: null };
