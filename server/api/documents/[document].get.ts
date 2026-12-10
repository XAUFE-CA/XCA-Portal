import documents from "#portal-documents";

export default defineEventHandler((event) => {
  const document = getRouterParam(event, "document");
  if (document !== "about" && document !== "privacy" && document !== "terms") {
    throw createError({ statusCode: 404, statusMessage: "Not Found" });
  }
  return documents[document];
});
