/* Site settings. Edit these after setup; see README.md. */
window.GIW_CONFIG = {
  siteName: "Global Incident Watch",
  domain: "globalincidentwatch.com",
  // GitHub repo that hosts this site; used for "Report an incident" and Discussions.
  repo: "entrapfeed-collab/global-incident-watch",
  // Discussion threads use giscus (GitHub Discussions). Fill these in from https://giscus.app
  // after enabling Discussions on the repo. Leave repoId empty to show a setup notice instead.
  giscus: {
    repoId: "R_kgDOWVwmgQ",
    category: "Announcements",
    categoryId: "DIC_kwDOWVwmgc4DNoHc",
    communityCategory: "General",
    communityCategoryId: "DIC_kwDOWVwmgc4DNoHd"
  },
  // Contact / feedback form on the About page. Submissions go through FormSubmit (formsubmit.co)
  // and are emailed to this address. After the first submission, FormSubmit sends a one-time
  // activation email to this inbox; click it. FormSubmit then offers a random alias you can paste
  // here instead, so the address is not shown in the page source.
  contact: {
    email: "",   // shown as a fallback in error messages; left blank to keep the address private
    endpoint: "https://formsubmit.co/ajax/bfdd3e7a9654502406f6929187aaa1e8"
  },
  // Discourse forum (member sign-up, profiles, forums, Q&A). Paste the forum's address once it exists,
  // e.g. "https://globalincidentwatch.discourse.group" or "https://forum.globalincidentwatch.com".
  // Leave empty to hide the forum buttons.
  forum: {
    url: "https://globalincidentwatch.discourse.group"
  },
  // Daily email digest (Buttondown, https://buttondown.com). Create a free account, then put your
  // Buttondown username here. The sign-up forms on the site post straight to Buttondown, which sends a
  // confirmation email. The daily digest is built and sent by .github/workflows/digest.yml once the
  // repo secret BUTTONDOWN_API_KEY is added. Leave username empty to hide the sign-up forms.
  newsletter: {
    username: "extrik8t"
  },
  // Google Analytics 4 measurement ID (starts with G-). Leave empty to turn analytics off.
  ga4Id: "G-DD75BETSP5",
  // Links shown on the extrication (GVEI) section.
  gvei: {
    facebookGroup: "",   // e.g. https://www.facebook.com/groups/...
    facebookPage: "",
    instagram: ""
  }
};
