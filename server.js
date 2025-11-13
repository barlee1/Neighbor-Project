const express = require("express");
const fs = require("fs");

const app = express();
const PORT = 3000;

app.use(express.json());

// Helper Function
function getAllCombos(arr) {
  const results = [];

  // the total number of combinations possible
  const total = 2 ** arr.length;

  for (let mask = 1; mask < total; mask++) {
    const combo = [];

    for (let i = 0; i < arr.length; i++) {
      if (mask & (1 << i)) combo.push(arr[i]);
    }
    results.push(combo);
  }
  return results;
}

// Create listing matrix based on width and length
function createListingMatrix(listing) {
  const widthCells = listing.width / 10;
  const lengthCells = listing.length / 10;

  // Create a 2D array filled with 0
  const matrix = Array.from({ length: widthCells }, () =>
    Array(lengthCells).fill(0)
  );

  return matrix;
}

// create vehicle metrix based on length
function createVehicleMatrices(vehicles) {
  const carMatrices = [];

  for (const v of vehicles) {
    const carLengthCells = Math.ceil(v.length / 10);

    // Create 1D array for one car (length only)
    const singleCarMatrix = Array(carLengthCells).fill(carLengthCells);

    // Push one for each quantity
    for (let i = 0; i < v.quantity; i++) {
      carMatrices.push(singleCarMatrix);
    }
  }

  return carMatrices;
}

// run location search paralle
function processLocation(
  locationId,
  listings,
  carMatrices,
  totalVehicleArea,
  longestCar
) {
  return new Promise((resolve) => {
    let maxCarLength = 0;
    let maxNumberofLongestCar = 0;
    let totalStorageSpots = 0;

    for (const listing of listings) {
      const lanes = listing.length / 10;
      const depth = listing.width;
      listing.lanes = lanes;
      listing.depth = depth;

      totalStorageSpots += lanes * (depth / 10);

      if (depth > maxCarLength) {
        // Found a new max depth — reset counters
        maxCarLength = depth;
        maxNumberofLongestCar = lanes;
      } else if (depth === maxCarLength) {
        // If another listing has the same max depth, add its lanes
        maxNumberofLongestCar += lanes;
      }
    }

    if (longestCar > maxCarLength || totalVehicleArea > totalStorageSpots) {
      return resolve(null); // location can't fit cars
    }

    const combos = getAllCombos(listings);
    const successfulCombos = [];
    let bestCombo = null;

    for (const combo of combos) {
      // Make a deep copy of carMatrices for this combo
      const carMatricesCopy = carMatrices.map((matrix) => matrix.slice());
      let carSpotCounter = 0;
      let carPlaced = false;

      // Iterate through each listing in this combo
      for (const listing of combo) {
        const listingMatrix = createListingMatrix(listing);

        // Iterate through each lane with its index
        for (const [laneIndex, lane] of listingMatrix.entries()) {
          // Iterate through each car matrix (different car types)
          for (
            let carTypeIndex = 0;
            carTypeIndex < carMatricesCopy.length;
            carTypeIndex++
          ) {
            const carRow = carMatricesCopy[carTypeIndex];

            // Try placing each car spot
            for (
              let carSpotIndex = 0;
              carSpotIndex < carRow.length;
              carSpotIndex++
            ) {
              let carSpot = carRow[carSpotIndex];
              if (carSpot === 0) continue; // Already placed

              // Iterate through the lane’s unit spots (with index)
              for (const [unitIndex, unitSpot] of lane.entries()) {
                if (unitSpot !== 0) continue; // Occupied

                // Place the car
                lane[unitIndex] = carSpot;
                listingMatrix[laneIndex][unitIndex] = carSpot;
                carMatricesCopy[carTypeIndex][carSpotIndex] = 0;
                carSpotCounter++;
                break; // Move to next car
              }
            }
          }
        }
      }

      // Check if all cars placed
      carPlaced = carMatricesCopy.every((row) => row.every((val) => val === 0));

      if (carPlaced) {
        successfulCombos.push(combo);
      }
    }

    if (!successfulCombos || successfulCombos.length === 0) {
      return resolve(null);
    }

    bestCombo = successfulCombos.reduce((min, combo) => {
      if (!Array.isArray(combo) || combo.length === 0) return min;

      const comboPrice = combo.reduce(
        (sum, l) => sum + (l?.price_in_cents || 0),
        0
      );
      const minPrice = min.reduce(
        (sum, l) => sum + (l?.price_in_cents || 0),
        0
      );
      return comboPrice < minPrice ? combo : min;
    });

    resolve({
      location_id: locationId,
      listings: bestCombo,
      total_price_in_cents: bestCombo.reduce(
        (sum, l) => sum + l.price_in_cents,
        0
      ),
    });
  });
}

// Endpoint to handle POST requests
app.post("/", async (req, res) => {
  try {
    const inputVehicles = req.body;

    if (!Array.isArray(inputVehicles)) {
      return res
        .status(400)
        .json({ error: "Input must be an array of objects" });
    }

    // Load data from listings.json
    let data = [];
    if (fs.existsSync("listings.json")) {
      data = JSON.parse(fs.readFileSync("listings.json", "utf8"));
    }

    // Group listings by location_id
    const listingsByLocation = {};
    for (const listing of data) {
      if (!listingsByLocation[listing.location_id]) {
        listingsByLocation[listing.location_id] = [];
      }
      listingsByLocation[listing.location_id].push(listing);
    }

    // add variables based off of user input
    const totalVehicleArea =
      inputVehicles.reduce((sum, v) => sum + v.length * v.quantity, 0) / 10;
    const longestCar = Math.max(...inputVehicles.map((v) => v.length));

    // set up matrix to track if car has been placed
    const carMatrices = createVehicleMatrices(inputVehicles);
    console.log("Car matrices:", carMatrices);

    // Combine each car matrix into one master grid (stacked vertically)
    const masterMatrix = carMatrices.flat();
    console.log("Master Matrix:", masterMatrix);

    // Search logic
    const promises = Object.entries(listingsByLocation).map(
      ([locId, listings]) =>
        processLocation(
          locId,
          listings,
          carMatrices,
          totalVehicleArea,
          longestCar
        )
    );

    const resultsArray = await Promise.all(promises);
    const results = resultsArray.filter((r) => r !== null);

    // Return results
    const formattedResults = results.map((r) => ({
      location_id: r.location_id,
      listing_ids: r.listings.map((l) => l.id),
      total_price_in_cents: r.total_price_in_cents,
    }));

    res.setHeader("Content-Type", "application/json");
    res.setHeader("Content-Type", "application/json");
    res.send(JSON.stringify(formattedResults, null, 2));
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Server error" });
  }
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
