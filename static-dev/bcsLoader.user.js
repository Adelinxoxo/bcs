// ==UserScript==
// @name         BCS - Bondage Club Submission (Dev Loader)
// @namespace    BCS
// @version      1.1.0
// @description  Development loader for the "Bondage Club Submission" (BCS) mod - loads from localhost
// @author       the BCS team, based on BC+ by Seles84
// @include      /^https:\/\/(www\.)?bondageprojects\.elementfx\.com\/R\d+\/(BondageClub|\d+)(\/((index|\d+)\.html)?)?$/
// @include      /^https:\/\/(www\.)?bondage-europe\.com\/R\d+\/(BondageClub|\d+)(\/((index|\d+)\.html)?)?$/
// @include      /^https:\/\/(www\.)?bondageeurope\.com\/R\d+\/(BondageClub|\d+)(\/((index|\d+)\.html)?)?$/
// @include      /^https:\/\/(www\.)?bondage-asia\.com\/club\/R\d+(\/((index|\d+)\.html)?)?$/
// @run-at       document-end
// @grant        none
// ==/UserScript==

// eslint-disable-next-line no-restricted-globals
setTimeout(
    function () {
        if (window.BCS === undefined) {
            const n = document.createElement("script");
            n.setAttribute("language", "JavaScript");
            n.setAttribute("crossorigin", "anonymous");
            n.setAttribute("src", "http://localhost:3045/bcs.js?_=" + Date.now());
            n.onload = () => n.remove();
            document.head.appendChild(n);
        }
    },
    2000
);
