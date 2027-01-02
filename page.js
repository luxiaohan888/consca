if (["127.0.0.1", "localhost", "[::1]"].includes(location.hostname)) {
  document.querySelector(".private").hidden = false;
}
