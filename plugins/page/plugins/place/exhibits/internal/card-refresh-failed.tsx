import { PlaceCard } from "../../web/components/place-card";

/** A picked place whose last refresh was refused: the card says why, in full. */
export default function PlaceCardRefreshFailed() {
  return (
    <PlaceCard
      data={{
        name: "Le Comptoir du Panthéon",
        category: "Café",
        address: "5 Rue Soufflot, 75005 Paris, France",
      }}
      refresh={{
        refreshing: false,
        error:
          "This month's Google Maps limit is reached. Place lookups are back 1 Jan, or once you raise the overage budget in Settings → Config.",
        refresh: () => {},
      }}
      onReplace={() => {}}
    />
  );
}
