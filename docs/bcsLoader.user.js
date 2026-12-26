// ==UserScript==
// @name         BCS - Bondage Club Submission
// @namespace    BCS
// @version      1.0.0
// @description  Loads the newest version of BCS (Bondage Club Submission) in the club
// @author       Adelin, based on BC+ by Seles84
// @icon         https://adelinxoxo.github.io/bcs/icon.svg
// @include      /^https:\/\/(www\.)?bondageprojects\.elementfx\.com\/R\d+\/(BondageClub|\d+)(\/((index|\d+)\.html)?)?$/
// @include      /^https:\/\/(www\.)?bondage-europe\.com\/R\d+\/(BondageClub|\d+)(\/((index|\d+)\.html)?)?$/
// @include      /^https:\/\/(www\.)?bondageeurope\.com\/R\d+\/(BondageClub|\d+)(\/((index|\d+)\.html)?)?$/
// @include      /^https:\/\/(www\.)?bondage-asia\.com\/club\/R\d+(\/((index|\d+)\.html)?)?$/
// @run-at       document-end
// @grant        none
// ==/UserScript==

setTimeout(function () {
    if (window.BCS === undefined) {
        const script = document.createElement("script");
        script.crossOrigin = "anonymous";
        script.src = "https://adelinxoxo.github.io/bcs/bcs.js?_=" + Date.now();
        script.onload = () => script.remove();
        document.head.appendChild(script);
    }
}, 2000);
