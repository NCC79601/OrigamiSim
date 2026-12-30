using Documenter
using DocumenterCitations
using OrigamiSim

bibliography = CitationBibliography(joinpath(@__DIR__, "src", "references.bib"))

makedocs(;
    modules = [OrigamiSim],
    sitename = "OrigamiSim",
    authors = "OrigamiSim contributors",
    remotes = nothing,
    format = Documenter.HTML(; prettyurls = false, edit_link = nothing, repolink = ""),
    plugins = [bibliography],
    pages = [
        "Free folding" => "index.md", "Studio controls" => "studio.md", "Julia API" => "api.md"],
    checkdocs = :exports
)
