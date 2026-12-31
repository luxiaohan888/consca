if (["127.0.0.1", "localhost", "[::1]"].includes(location.hostname)) {
  document.querySelector(".private").hidden = false;
}

// Paste the public paper URL here to enable the link.
const paperUrl = "";
if (paperUrl) {
  const paper = document.querySelector("#paper");
  paper.href = paperUrl;
  paper.removeAttribute("aria-disabled");
  paper.querySelector("small").hidden = true;
}
