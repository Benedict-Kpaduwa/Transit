"""
What the server says, in the reader's language.

English text is its own key: `tr("Walk {distance} to {place}", ...)` looks the
sentence up in the French list and falls back to the English. To add a
language, add its list here and its code to LANGUAGES. The web app does the
same with its own words, in frontend/src/lib/i18n.
"""

from contextvars import ContextVar
from datetime import datetime
from typing import Dict, Literal, get_args

from fastapi import Query

Language = Literal["en", "fr"]
LANGUAGES = get_args(Language)

_current: ContextVar[str] = ContextVar("language", default="en")


def current() -> str:
    return _current.get()


def use(code: str) -> None:
    """For the rest of this request, or this task."""
    _current.set(code)


async def from_request(
    lang: Language = Query("en", description="Language of any text in the answer"),
) -> None:
    # async on purpose: a plain function would run in another thread, where
    # setting the language would be forgotten.
    use(lang)


FRENCH: Dict[str, str] = {
    # Lines, as said in a sentence
    "Red Line": "ligne rouge",
    "Blue Line": "ligne bleue",
    "Green Line": "ligne verte",
    "Orange Line": "ligne orange",
    "Yellow Line": "ligne jaune",
    "Capital Line": "ligne Capital",
    "Metro Line": "ligne Metro",
    "Valley Line": "ligne Valley",
    "Expo Line": "ligne Expo",
    "Millennium Line": "ligne Millennium",
    "Canada Line": "ligne Canada",
    "Line 1": "ligne 1",
    "Line 2": "ligne 2",
    "Line 4": "ligne 4",
    "Line 5": "ligne 5",
    "Line 6": "ligne 6",
    "LRT": "TLR",
    "Subway": "métro",
    "Métro": "métro",
    # Trip steps
    "Your start point": "Votre point de départ",
    "your destination": "votre destination",
    "Take the {what}": "Prenez la {what}",
    "Take the {what} train": "Prenez le train {what}",
    "Take the {rail}": "Prenez le {rail}",
    "Take {what}": "Prenez {what}",
    "Take Route {what}": "Prenez l'autobus {what}",
    "{step} towards {headsign}": "{step} en direction de {headsign}",
    "Change at {place}": "Correspondance à {place}",
    "Walk {distance} to {place}": "Marchez {distance} jusqu'à {place}",
    "Drive to {place}": "Roulez jusqu'à {place}",
    "Cycle to {place}": "Pédalez jusqu'à {place}",
    "{station} park and ride": "{station} (stationnement incitatif)",
    # Problems
    "The transit schedule is still loading. Try again in a moment.":
        "L'horaire est en cours de chargement. Réessayez dans un instant.",
    "No transit route found between these places.":
        "Aucun trajet en transport en commun entre ces deux endroits.",
    "No route found without {routes}.": "Aucun trajet trouvé sans {routes}.",
    "No park and ride makes sense for this trip.":
        "Aucun stationnement incitatif ne convient à ce trajet.",
    "No station is close enough to cycle to for this trip.":
        "Aucune station n'est assez proche à vélo pour ce trajet.",
    "No route found": "Aucun itinéraire trouvé",
    # Search
    "Stop {code}, {city}": "Arrêt {code}, {city}",
    "{rail} station, {lines}": "Station de {rail}, {lines}",
    " and ": " et ",
    # Alerts
    "Service notice": "Avis de service",
    "No service": "Aucun service",
    "Reduced service": "Service réduit",
    "Significant delays": "Retards importants",
    "Detour": "Détour",
    "Additional service": "Service supplémentaire",
    "Modified service": "Service modifié",
    "Stop moved": "Arrêt déplacé",
    "No effect": "Aucune incidence",
    "Accessibility issue": "Problème d'accessibilité",
    # Notifications
    "Route {route}": "Ligne {route}",
    "Notifications are on": "Les notifications sont activées",
    "You'll hear when it's time to leave, and about trouble on routes you watch.":
        "Vous serez averti quand il est temps de partir et en cas de problème sur vos lignes.",
    "{count} new alerts on your routes": "{count} nouveaux avis sur vos lignes",
    "Route {routes}: {title}": "Ligne {routes} : {title}",
    "Alert: {title}": "Avis : {title}",
    " ({count} min late)": " ({count} min de retard)",
    " (on time)": " (à l'heure)",
    ", 1 change": ", 1 correspondance",
    ", {count} changes": ", {count} correspondances",
    "{name} at {time}{how} from {stop}{changes}. Arrive {arrival}.":
        "{name} à {time}{how}, départ de {stop}{changes}. Arrivée à {arrival}.",
    "Your commute needs another look": "Votre trajet quotidien est à revoir",
    "A stop on it has changed. Open the app to update it.":
        "Un de ses arrêts a changé. Ouvrez l'application pour le mettre à jour.",
    "The {time} {name} is cancelled": "Annulé : {name} de {time}",
    "The {time} {name} is {count} min late": "{count} min de retard : {name} de {time}",
    "The {time} {name} is back on time": "De retour à l'heure : {name} de {time}",
    "Leave by {time}. {ride}": "Partez avant {time}. {ride}",
    "Leave now for work": "Partez maintenant pour le travail",
    "Leave now for home": "Partez maintenant pour la maison",
    "Leave by {time} for work": "Partez avant {time} pour le travail",
    "Leave by {time} for home": "Partez avant {time} pour la maison",
}

_LISTS = {"fr": FRENCH}


def tr(text: str, **values) -> str:
    text = _LISTS.get(current(), {}).get(text, text)
    return text.format(**values) if values else text


def capital(text: str) -> str:
    return text[:1].upper() + text[1:]


def clock(when: datetime) -> str:
    """ "12:25 pm", or "12 h 25"."""
    if current() == "fr":
        return f"{when.hour} h {when.minute:02d}"
    return when.strftime("%-I:%M %p").lower()


def price(dollars: float) -> str:
    """ "$4.00", or "4,00 $"."""
    if current() == "fr":
        return f"{dollars:.2f}".replace(".", ",") + "\u00a0$"
    return f"${dollars:.2f}"


def decimal(number: float) -> str:
    text = f"{number:.1f}"
    return text.replace(".", ",") if current() == "fr" else text
