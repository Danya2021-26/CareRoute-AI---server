
const censusData = require("./jharkhandCensus2011.json");

if (!censusData || !Array.isArray(censusData.districts)) {
    throw new Error(
        "Invalid Jharkhand Census JSON: districts array not found"
    );
}

module.exports = censusData.districts;
