import { useEffect, useRef } from "react";
import type { Map as MapboxMap } from "mapbox-gl";
import { MIN_3D_ZOOM, Vehicle3DLayer } from "@/lib/map/vehicle-3d-layer";
import type { MapVehicle } from "@/components/map/vehicle-layer";

interface Props {
  map: MapboxMap;
  /** Changes whenever the base style is replaced, which drops every layer. */
  styleEpoch: number;
  vehicles: MapVehicle[];
  darkMap: boolean;
}

export default function Vehicle3D({ map, styleEpoch, vehicles, darkMap }: Props) {
  const layerRef = useRef<Vehicle3DLayer | null>(null);

  useEffect(() => {
    const container = map.getContainer();
    // CSS turns a 2D marker into a floating label once its model is showing.
    const update = () =>
      container.classList.toggle("vehicles-3d", map.getZoom() >= MIN_3D_ZOOM);
    const layer = new Vehicle3DLayer((type) =>
      container.classList.add(type === "Bus" ? "has-bus-model" : "has-train-model")
    );
    layerRef.current = layer;
    update();
    map.on("zoom", update);
    return () => {
      map.off("zoom", update);
      container.classList.remove("vehicles-3d", "has-bus-model", "has-train-model");
      // The map may already have been destroyed with the page.
      if (map.style && map.getLayer(layer.id)) map.removeLayer(layer.id);
      layer.dispose();
      layerRef.current = null;
    };
  }, [map]);

  useEffect(() => {
    const layer = layerRef.current;
    if (layer && !map.getLayer(layer.id)) map.addLayer(layer);
  }, [map, styleEpoch]);

  useEffect(() => {
    layerRef.current?.setVehicles(vehicles);
  }, [vehicles]);

  useEffect(() => {
    layerRef.current?.setDarkMap(darkMap);
  }, [map, darkMap]);

  return null;
}
