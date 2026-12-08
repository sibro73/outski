# Builds the game and the backend into one image; the backend serves the game at /
# docker build -t daily-descent .

FROM node:22-alpine AS game
WORKDIR /app/game
COPY game/package.json game/package-lock.json ./
RUN npm ci --omit=dev
COPY rules.json shop.json season.json /app/
COPY game/build.mjs ./
COPY game/src ./src
COPY game/public ./public
# ads: docker build --build-arg ADS_CLIENT=ca-pub-… (ADS_TEST=1 for Google test ads); empty = no ads
ARG ADS_CLIENT=
ARG ADS_TEST=
RUN ADS_CLIENT=$ADS_CLIENT ADS_TEST=$ADS_TEST node build.mjs

FROM eclipse-temurin:21-jdk AS backend
WORKDIR /app/backend
COPY rules.json shop.json season.json /app/
COPY backend/.mvn .mvn
COPY backend/mvnw backend/pom.xml ./
RUN ./mvnw -B -q dependency:go-offline
COPY backend/src ./src
COPY --from=game /app/game/dist/ src/main/resources/static/
RUN ./mvnw -B -q package -DskipTests

FROM eclipse-temurin:21-jre
RUN useradd --system app
USER app
WORKDIR /app
COPY --from=backend /app/backend/target/*.jar app.jar
EXPOSE 8080
# small heap settings so it also runs on 512 MB free tiers
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=70", "-XX:+UseSerialGC", "-Xss512k", "-XX:TieredStopAtLevel=1", "-jar", "app.jar"]
