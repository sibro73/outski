# Builds the game and the backend into one image; the backend serves the game at /
# docker build -t daily-descent .

FROM node:22-alpine AS game
WORKDIR /app/game
COPY game/package.json game/package-lock.json ./
RUN npm ci --omit=dev
COPY rules.json /app/rules.json
COPY game/build.mjs ./
COPY game/src ./src
RUN node build.mjs

FROM eclipse-temurin:21-jdk AS backend
WORKDIR /app/backend
COPY rules.json /app/rules.json
COPY backend/.mvn .mvn
COPY backend/mvnw backend/pom.xml ./
RUN ./mvnw -B -q dependency:go-offline
COPY backend/src ./src
COPY --from=game /app/game/dist/index.html src/main/resources/static/index.html
RUN ./mvnw -B -q package -DskipTests

FROM eclipse-temurin:21-jre
RUN useradd --system app
USER app
WORKDIR /app
COPY --from=backend /app/backend/target/*.jar app.jar
EXPOSE 8080
ENTRYPOINT ["java", "-jar", "app.jar"]
