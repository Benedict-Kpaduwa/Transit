import MapKit
import Observation

/// Apple Maps place search. Replaces the Mapbox Search Box / geocoding calls the web app makes.
@Observable
final class PlaceSearch: NSObject, MKLocalSearchCompleterDelegate {
    var query = "" {
        didSet { completer.queryFragment = query }
    }
    private(set) var results: [MKLocalSearchCompletion] = []

    private let completer = MKLocalSearchCompleter()

    override init() {
        super.init()
        completer.delegate = self
        completer.region = City.current.mapRegion
        completer.resultTypes = [.address, .pointOfInterest, .query]
    }

    func completerDidUpdateResults(_ completer: MKLocalSearchCompleter) {
        results = completer.results
    }

    func completer(_ completer: MKLocalSearchCompleter, didFailWithError error: Error) {}

    /// Resolve a completion into a concrete map item with coordinates.
    func resolve(_ completion: MKLocalSearchCompletion) async -> MKMapItem? {
        let request = MKLocalSearch.Request(completion: completion)
        request.region = City.current.mapRegion
        return try? await MKLocalSearch(request: request).start().mapItems.first
    }
}
