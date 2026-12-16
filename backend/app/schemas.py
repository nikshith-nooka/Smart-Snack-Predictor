from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints, model_validator

Diet = Literal["None", "Vegetarian", "Vegan", "Gluten-Free", "Keto"]
Goal = Literal["Lose Weight", "Maintain Weight", "Gain Muscle", "Eat Healthier"]
Mood = Literal["Happy", "Stressed", "Tired", "Neutral", "Sad", "Energetic", "Calm"]
# One allergy or pantry item ("peanuts", "greek yogurt"). Bounded so a request cannot ship a huge regex.
Allergy = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]
Item = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
MAX_AVOID = 50  # what a Profile can hold: 20 allergies plus 30 exclusions, sent as one list by the GET routes and /api/scan
MAX_SEED = 2**31 - 1  # seeds feed numpy's random_state, which takes at most 2**32 - 1
Seed = Annotated[int, Field(ge=0, le=MAX_SEED)]
Barcode = Annotated[str, StringConstraints(pattern=r"^\d{4,14}$")]


class Nutrients(BaseModel):
    """Per 100 g, as printed on a nutrition label."""
    energy_kcal: float = Field(ge=0, le=900)
    fat: float = Field(ge=0, le=100)
    saturated_fat: float = Field(ge=0, le=100)
    carbohydrates: float = Field(ge=0, le=100)
    sugars: float = Field(ge=0, le=100)
    fiber: float | None = Field(default=None, ge=0, le=100)
    proteins: float = Field(ge=0, le=100)
    salt: float = Field(ge=0, le=100)
    fruits_veg_legumes: float | None = Field(default=None, ge=0, le=100, description="% fruit, vegetables, legumes")

    @model_validator(mode="after")
    def consistent(self):
        if self.saturated_fat > self.fat:
            raise ValueError("saturated_fat cannot exceed fat")
        if self.sugars > self.carbohydrates:
            raise ValueError("sugars cannot exceed carbohydrates")
        if self.fat + self.carbohydrates + self.proteins + self.salt + (self.fiber or 0) > 105:
            raise ValueError("macronutrients add up to more than 100 g per 100 g")
        return self


class Profile(BaseModel):
    dietaryPreferences: list[Diet] = Field(default_factory=list, max_length=5)
    allergies: list[Allergy] = Field(default_factory=list, max_length=20)
    goals: list[Goal] = Field(default_factory=list, max_length=4)
    pantryItems: list[Item] = Field(default_factory=list, max_length=30)
    # Ingredients the person leaves out for any reason ("palm oil", "coconut"): filtered like allergy words.
    exclusions: list[Item] = Field(default_factory=list, max_length=30)

    @property
    def avoid(self) -> list[str]:
        """Allergies plus excluded ingredients: everything a suggestion must not contain."""
        return list(dict.fromkeys(self.allergies + self.exclusions))


# A barcode or a recipe/food id ("apple-cake", "estimate-samosa", "usda-171688").
SnackId = Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^[a-z0-9][a-z0-9-]{0,59}$")]


class TasteSignals(BaseModel):
    """What the person did in the app, newest first, as snack ids. Kept in their browser and sent with a request;
    the server stores none of it. Used only to reorder snacks that already pass every rule."""
    saved: list[SnackId] = Field(default_factory=list, max_length=50)
    logged: list[SnackId] = Field(default_factory=list, max_length=50)
    viewed: list[SnackId] = Field(default_factory=list, max_length=50)
    dismissed: list[SnackId] = Field(default_factory=list, max_length=50)


class PredictRequest(BaseModel):
    name: str = Field(default="Your snack", max_length=120)
    nutrients: Nutrients


class CompareItem(BaseModel):
    code: Barcode | None = None
    name: str | None = Field(default=None, max_length=120)
    nutrients: Nutrients | None = None

    @model_validator(mode="after")
    def one_source(self):
        if (self.code is None) == (self.nutrients is None):
            raise ValueError("give either a barcode or nutrients")
        return self


class CompareRequest(BaseModel):
    items: list[CompareItem] = Field(min_length=2, max_length=4)


class RecommendRequest(BaseModel):
    profile: Profile = Field(default_factory=Profile)
    craving: str = Field(default="", max_length=200)
    activity: str = Field(default="", max_length=200)
    mood: Mood | None = None
    time_of_day: Literal["morning", "afternoon", "evening"] | None = None
    limit: int = Field(default=5, ge=1, le=20)
    seed: Seed = 0
    taste: TasteSignals = Field(default_factory=TasteSignals)


class PantryRequest(BaseModel):
    items: list[Item] = Field(min_length=1, max_length=30)
    profile: Profile = Field(default_factory=Profile)


class MoodRequest(BaseModel):
    text: str = Field(min_length=3, max_length=2000)
    profile: Profile = Field(default_factory=Profile)
    seed: Seed = 0
