-- many more shop items and slots (goggles, gloves, back, poles, effects): room for owning and wearing all of them
ALTER TABLE players ALTER COLUMN loadout SET DATA TYPE VARCHAR(1000);
ALTER TABLE players ALTER COLUMN owned SET DATA TYPE VARCHAR(8000);
